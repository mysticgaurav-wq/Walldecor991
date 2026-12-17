# Universal PDF Importer V12

Open the Admin dashboard with a verified staff or super admin account. Use **Universal PDF Importer V12** for local extraction. **AI PDF Uploader** retains the previous workflow.

1. Add PDFs. Exclude covers, company pages and unrelated logos. Verify crops, main colour, pages and room assignments. Use the same room for consecutive colour pages of one design. Review supplier codes, product names, and embedded branding.
2. Choose **Upload selected** for checked designs across all files. **Save all as drafts** includes unchecked designs too. Both skip hidden photos, excluded logos and index rows. Both open a confirmation before writing.
3. Confirm category and pricing unit for each group. Leave selling prices off unless each entered unit price is a reviewed retail price for all colours. Select **Save private drafts** once. Stay on the page until completion.
4. Open **Draft Products** to review each colour, set prices and confirm publishing rights. Each colour has a separate draft with its own source page and supplier SKU. A shared WD12 collection links the design. Only the primary colour inherits the entered store code. Blank codes use the existing allocator at publication. Published colours are separate catalogue records.
5. Use **Import History** for rollback before publication. This removes draft records only. It does not remove stored images or unpublish products. After an interrupted import, check history and drafts before retrying. Reimporting an uncoded file can create duplicates.

Processing runs in the browser. Uploaded media uses private draft paths. The original PDF stays local. Review state is in memory in this integration and disappears when leaving the page. Export ZIP before leaving if a local copy is needed. Admin exports contain private information.

## Verification

Run `npx --no-install tsx --test tests/universalDrafts.test.mjs`, `npm run lint` and `npm run build`. Test with Firebase emulators or staging before merging. Check one and seven colours, a missing room, a duplicate code, a cover, an introduction, and a second room. Verify draft-only writes, rights and price checks, rollback, and suppression of original supplier filenames and codes on publication.

## Bundled browser runtime

The standalone editor in public/importer-v12 uses the legacy minified PDF.js distribution (pdfjs-dist 5.6.205, including its worker and wasm directory), tesseract.js-core 7.0.0 LSTM JS and WASM, and English Tesseract trained data from the Debian tesseract-ocr-eng package. The editor includes license text and links to the wasm notices. Update the reader and worker together. This bundle is independent of the AI uploader's npm PDF.js version.
