# Walldecor99 V14 integration

Based on Walldecor991 main at 6c8b22deade5c47e438a96d218b362cfbe8cfd7d. The existing Firebase project, authentication, storage rules, Firestore rules and storefront remain in place. No migration, auto-publication or live writes on install.

## Importing

Open Admin → Universal Importer V14. The admin header and Catalogue Management open the same importer. The previous PDF extraction components are retained for rollback. Legacy importer-v12 asset paths and WD12 draft identifiers preserve compatibility. Select a local file again when opening the importer from a catalogue card.

1. Upload a PDF or photos. Inspect catalogue and crop suggestions. Optional Gemini review sends selected pages through the existing authenticated backend. Configure a server-side key only if using that feature.
2. Review saves private drafts. Check supplier codes, colours, photos and prices. Optional recovery is limited to the same trusted browser, project and account for 24 hours. Check Import History before retrying an uncertain final write.
3. Select eligible rows, confirm publishing rights and explicitly approve publishing. The separate live price tools change existing products only after confirmation.

## Sales

Verified super admins can open Private Suppliers, Customers & Users, Quotations and Orders. Supplier stock is manually maintained. Online payment, visualization and new background jobs remain disabled. The loaded customer list can be searched. New sales quotations use the existing quotations collection. Costs stay in the editor. Payment entries are manually recorded against the quote. WhatsApp opens a draft summary only.

Approve a V14 sales quote, open the saved quote under the creating admin account and choose Create confirmed order. A Firestore transaction checks the current approved quote, rejects a second conversion and uses the quote number as the order reference. The order retains full value. Deposits stay on the quote. The overview sums confirmed, dispatched and delivered orders in the loaded list only. It is not a receipt or profit report. The existing queries cap orders and quotations at 100 each, import jobs at 60 and drafts at 300.

## Verification before release

Run npm run lint, npm run test:unit and npm run build. Use an isolated Firebase test project for authenticated admin and staff smoke tests of private previews, publication, supplier pricing and conversion. Verify the actual preview domain in Firebase Auth. Avoid real customer data during acceptance tests. Changes made only in AI Studio after the baseline must be reconciled before merging. Roll back by switching to the original branch before deployment. No data rollback is included.
