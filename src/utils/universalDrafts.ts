import type { ProductDraftRecord } from '../types/index';

export type Draft = Omit<ProductDraftRecord, 'id' | 'createdAt' | 'updatedAt'>;
export interface Design {
  resetPrice?: boolean; subcategory?:string; supplier?: string; file: string; page: number; label: string; category: string; name: string;
  description: string; design: string; code: string; price: number; review: boolean;
  room?: Blob; room2?: Blob; detail?: Blob;
  colours: { image: Blob; sku: string; name: string; page: number }[];
}
export type Mapping = Record<string, { id: string; unit: Draft['unit'] }>;

export function validateDesigns(rows: Design[], existing: string[]) {
  if (!rows.length) throw Error('Add a PDF or photo and select designs first.');
  const codes = new Set(existing.map(c => c.trim().toLowerCase()).filter(Boolean));
  let count = 0;
  for (const row of rows) {
    if (!row.colours.length || !row.name.trim()) throw Error('Missing product or name.');
    if ((/wallpaper/i.test(row.label) || row.colours.length > 1) && !row.room)
      throw Error('Link a room preview first · ' + row.file + ' · page ' + row.page);
    const code = row.code.trim().toLowerCase();
    if (code && (codes.has(code) || code.length > 40)) throw Error('Duplicate or long store code · ' + code);
    if (code) codes.add(code);
    if (!Number.isFinite(row.price) || row.price < 0 || row.price > 10000000) throw Error('Check price on page ' + row.page);
    for (const image of [...row.colours.map(c => c.image), ...[row.room,row.room2,row.detail].filter(Boolean)]) {
      if (!image || !image.size || image.size > 10*1024*1024 || !/^image\/(jpeg|png|webp|avif)$/.test(image.type))
        throw Error('Invalid or oversized image · page ' + row.page);
    }
    count += row.colours.length;
  }
  // Import history keeps at most 500 IDs for rollback.
  if (count > 500) throw Error('Select up to 500 colours per batch.');
  return count;
}

type Upload = (image: Blob) => Promise<{mainImageRef: string; thumbnailRef: string}>;
export async function makeDrafts(rows: Design[], mapping: Mapping, usePrices: boolean, upload: Upload, batch: string) {
  const drafts: Draft[] = [];
  const cache = new Map<Blob, Awaited<ReturnType<Upload>>>();
  async function save(image: Blob) {
    if (!cache.has(image)) cache.set(image, await upload(image));
    return cache.get(image)!;
  }
  for (const [i,row] of rows.entries()) {
    const {id,unit} = mapping[row.label];
    const gallery = {
      lifestyle: row.room ? (await save(row.room)).mainImageRef : undefined,
      preview: row.room2 ? (await save(row.room2)).mainImageRef : undefined,
      closeup: row.detail ? (await save(row.detail)).mainImageRef : undefined,
    };
    for (const [j,colour] of row.colours.entries()) {
      const {mainImageRef,thumbnailRef} = await save(colour.image);
      const sellingPrice = usePrices && row.price > 0 ? row.price : null;
      drafts.push({
        sourceType:/\.(jpe?g|png|webp)$/i.test(row.file)?'images':'pdf', sourceCatalogueName:'WD12-' + row.file, sourcePageNumber:colour.page || row.page,
        collection:'WD12-' + batch + '-' + (i+1), categoryId:id, unit,
        name:j ? [row.design,row.label,colour.name].filter(Boolean).join(' ') : row.name,
        ...(row.subcategory?{subcategory:row.subcategory}:{}),color:colour.name, design:row.design, description:j ? '' : row.description,
        code:j ? '' : row.code.trim(), supplierSku:colour.sku || '', sellingPrice,
        mainImage:mainImageRef, mediaGallery:{...gallery,original:mainImageRef,thumbnail:thumbnailRef},
        availability:'Made to Order', status:'draft', rightsConfirmed:false,
        validationFlags:[...(row.review ? ['Review extraction'] : []), ...(!sellingPrice ? ['Set selling price'] : [])],
      });
    }
  }
  return drafts;
}
