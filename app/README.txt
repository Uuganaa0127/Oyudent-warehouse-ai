OYUDENT  /  Warehouse Desktop 2.8.1  /  Windows x64

Start
Close any earlier Warehouse window and server. Install the MSI on each PC and launch Oyudent Warehouse from Start. The app uses a recent local Node.js installation or downloads a verified Node.js runtime on first launch. The built-in browser requires Microsoft Edge WebView2 Runtime. This is an unsigned application. It opens the product library in a desktop window or a browser when needed. Use System check for runtime details. Keep your older folders in place. Desktop can use an existing Product-data folder from 2.7, 2.6, 2.5, 2.4, 2.3, 2.2 or 2.1 in place.
Manual editing works without an AI model. For local translation load one model in Unsloth Studio and choose Connect Unsloth. Supply the local Studio API port and key if required. Keep credentials out of product fields and chat.

Private GitHub sync
Install GitHub CLI, sign in using gh auth login --web and restart Warehouse. On each trusted PC open Learning > Transfer > Enable auto-sync. Warehouse syncs now, after successful training and when it detects new shared changes during its three-minute check. Sync now also sends corrections without training. Review conflicting products and terms in Transfer. Approved records, corrections, product photos and completed adapters are shared. Drafts and deletions stay local. Automatic sync is optional. With sync off, Back up to GitHub replaces the latest shared snapshot. Get from GitHub adds only new records.

Moving learning to another PC by folder or USB
1. On the source PC, open Learning > Transfer. Choose whether to include product photos. Select Export for another PC and choose a trusted location such as an encrypted USB drive.
2. Copy the entire new Oyudent-Learning folder. It includes approved products, their approved corrections, your glossary and completed LoRA runs with training and evaluation examples. Keep it private. Drafts, cancelled jobs, base models, application settings and search credentials stay on the original PC.
3. On the receiving PC, open Learning > Transfer > Choose transfer folder. Select the folder containing Learning.json. Check the totals and source, then confirm and select Import to this PC. Reimporting skips existing products, runs and glossary terms. Keep one PC as the source of corrections. A transfer is a snapshot and does not synchronize later edits.
4. Transferred examples can be used immediately. For local training or adapter inference, install Unsloth Studio for NVIDIA and restart Warehouse. With an 8 GB RTX 5060 choose Qwen3 4B in Training. The 8B training profile requires 9 GiB free on one GPU.
5. To use a completed adapter open Learning > Models. Choose Prepare base to download any missing weights, then Load model. A 4B adapter needs its matching 4B base and an 8B adapter needs its matching 8B base. If the larger model does not fit, train a fresh 4B adapter using the transferred examples. The portable translator download is separate.

Internet agent
If a search provider returns a challenge or HTTP 202, automatic queries pause. Use Google on the failed row, open the supplier result, then select Use this page. You can also paste a public supplier link or configure a Brave Search API key for this session.
Enter up to 25 product names, reference numbers or public supplier product URLs, one item per line. Click Run agent. Names go to the configured search service. A direct supplier URL skips search. The app checks candidate pages and exact product details, looks for online photos, reads visible label text in the first two downloaded images with Windows OCR, and prepares a local draft. Existing records are skipped. Select a draft and use Fill from web on a supplier URL to fill empty fields without replacing your edits.
The active local text model can check measurements found in supplier text and printed labels and draft English and Mongolian descriptions. Warehouse never passes raw images to the Qwen3 translator. An active translation adapter uses the deterministic quantity parser. If translation is offline, draft facts and photos remain available. OCR languages depend on installed Windows components. Check small type, similar variants, dimensions, decimal points, net contents and printed codes yourself.
Search listings can be incomplete, blocked or unavailable. Use Search Google for assisted selection. The Internet agent only examines published online photos retrieved for the current supplier page. It does not scan your PC. Stopping prevents the next draft from being saved, while earlier drafts remain in the library. Verify each source before approval.

Upgrade your translator
In System check, choose Set up Qwen3 8B, allow 7 GB free on disk and wait for the 5.03 GB model and runtime to finish verification. Restart the app. You can select Use Qwen3 4B and restart to go back. Older weights and your library stay in place. Portable inference can share work with the CPU if GPU memory is low.
For an accurate comparison, open Learning > Accuracy before upgrading. Test your baseline on a held-out set, then test the other model on the same set after restarting. Only identical sets yield a size comparison. Translation scores measure text, numbers and units. They do not evaluate web searches or picture selection.
In Learning > Training select Qwen3 4B or 8B. Unsloth uses separate trainable weights, not the portable inference file. The 8B option checks for 9 GiB of free GPU memory. Close other GPU applications if necessary. Each run creates a new adapter from the selected base and all eligible corrections.

Google search and photos
Choose Find product, enter a product or REF, then Search Google. Open a public supplier result in the built-in window, wait for the listing, then click Use this page. If desired, highlight the exact description first. For a brand, type the manufacturer into Find by brand, choose Search Google and select a catalogue page. Quick results uses a separate search service.
When a website returns HTTP 202, a pending request may be tried once after a short wait. Use Open in browser to select the rendered product if direct access still fails. Do not sign in. A page that only has pictures can still provide a photo.
Google Images and Capture photo let you frame the item visible in the built-in window. Only the crop you add is sent to the local photo store. A product page may show a different variant or a related item. Verify the REF and photo before approval.
On PCs using an external browser, paste the supplier URL back into Warehouse. Copy a photo from the browser or take a Windows snip, click Paste photo and press Ctrl+V.

Search without a brand
Choose Find product or use Chinese search. Enter a product name, supplier terms, REF or measurements. Leave the brand blank if unknown. Try "self-seal sterilization pouch 90 x 260 mm 200 pcs" or Chinese supplier wording. Select the matching source and review the description, packaging and dimensions. Check pack quantity, units, size and variant against the supplier page before applying suggestions.

Photos from a catalogue
Choose From PDF, open a local catalogue, select the correct page, and drag over a product image. Choose Add photo to product. Repeat for additional photos, then choose Done and save the product. Selectable text can be added if the PDF reader supports it. Scans require manual transcription.

Export
Choose Export, then Choose folder. Approved records are selected by default. Include drafts only if you want those as well. Open folder after export is selected by default. Open folder reopens the latest successful export during this session. Each export creates a new folder containing brand folders and an Unbranded group for items with no brand. Each product has English.txt, Mongolian.txt, Metadata.json and a Photos folder for available images. Check the summary for missing photos.

Try a brand
1. Type Renfert in Find by brand. Choose Find products. Renfert, Medesy and VITA use manufacturer-specific discovery. For other brands try a public supplier category with Catalogue URL, or search by brand. Review each candidate URL and brand.
2. Select products and enable photos and translation. Start with a small batch. A page can contain up to 100 items. Use Next page for more when available. Existing product URLs are skipped. Closing the progress dialog lets the import continue. Stop in the progress view to finish early.
3. Review results and open a draft. Check the source page, exact variant, REF, units and photos. Seller SKUs are hints. A single page might list several sizes or models. Review them individually before using a manufacturer REF.
4. If a photo is missing, try Get photos, use a direct picture URL, or choose Add from PC. The importer tries up to five main images and can try alternatives if none download. The editor holds up to ten saved images per product, in JPEG, PNG or WebP up to 8 MB each. Compare each image with the exact variant. Removing a photo removes its association when you save. Shared image files stay on disk.
5. If the translator was unavailable during import, connect it and click Translate both languages on each draft. Review English and Mongolian before checking the box to approve. No records are sent to live stock.
6. Incomplete sites, dynamic pages, access restrictions, nonstandard listings, conflicting brands and multiple variants can limit discovery. Find by brand cannot guarantee every SKU. A failed live catalogue check for supported brands may return saved links. There are three prepared bilingual examples for Renfert lay:art crystal, oasis and tropic s when their pages are unavailable. They are labelled and still require review. Photos need a reachable site or local file.

Corrections and Unsloth
- Approve a corrected record to replace its earlier wording in memory. Same brand, title, REF and source can reuse the latest approved translation without a model. Related items may supply up to two examples for terminology. The app suggests dental terminology and highlights missing or added numbers. Check product details, sizes, units, Mongolian wording and warnings manually. Saving a record as a draft withdraws it from active memory and regenerated training exports.
- Learning > Corrections shows before and after wording for edits saved since version 2.3.
- Learning > Training > Start training starts a local Unsloth fine-tune after you confirm. Close other GPU models first. The first run may download several GB. Keep Warehouse open. If the Python environment is missing, install Unsloth Studio for NVIDIA or point OY_TRAIN_PYTHON to a compatible Python executable and restart. Each run uses the base model and a separate copy of the training examples. It creates a separate adapter. Saving a correction alone never starts GPU training.
- After five distinct approved groups, a test set is available. In Learning > Accuracy, select the saved run and test the original translator. Under Models load the trained version, then test it on the same set. Compare rows with the same Set ID. Check exact matches, numbers and units, and word overlap. Review meaning and clinical claims manually. A high score on a few products is weak evidence.
- Models > Roll back restores the previous translator for this session. On restart the default translator returns and saved adapters remain available. An edit cannot remove data from past snapshots or trained adapters. Keep those files local and backed up.
- For manual training in Studio use Unsloth-train.jsonl and reserve Unsloth-eval.jsonl for testing. Approved-training.jsonl includes both sets.

Product-data folder
Products.json              Source catalogue and reviewed entries
Photos                     Deduplicated image files after a successful download or upload
Approved.csv               Approved details, direct source links and relative photo paths
Approved.json              Approved entries, image references and warehouse request text
Approved-training.jsonl    All approved bilingual examples
Unsloth-train.jsonl        Suggested training partition
Unsloth-eval.jsonl         Suggested evaluation partition

Keep Product-data backed up. Close open CSV files when refreshing exports. If an export is locked, close it, then click Refresh exports before using it. The catalogue is the source of truth.

Warehouse handoff
After approval select Copy request. In Oyudent Warehouse use Бараа → Бараа нэмэх → Хүсэлтээс бөглөх → Текстээс бөглөх. Paste the request and select Бүртгэлийн маягтад оруулах. Copy Монгол нэр and Copy Тайлбар fill separate fields. Attach the appropriate image from Photos separately. Check existing products, variants and units before saving.
Барааны зураг, нэр, үйлдвэрлэгч, REF, хэмжээ болон хоёр хэл дээрх тайлбарыг эх сурвалжтай тулгаж шалгана уу.

Technical notes
- Windows x64 with current NVIDIA drivers. The portable translator selects a Vulkan profile based on free memory and can fall back to CPU. Studio manages its own inference. The launcher reuses Node.js or downloads a verified local Node.js 24 runtime if needed. To use Node manually, install Node.js 24 LTS from https://nodejs.org/.
- Optional environment variables UNSLOTH_BASE_URL (http://127.0.0.1:PORT/v1), UNSLOTH_MODEL and UNSLOTH_API_KEY set the default local connection. Keep credentials outside product data.
- Google searches open the Google website with the terms you entered. Internet requests also go to public catalogue pages and photo hosts. General web searches use DuckDuckGo or Brave if BRAVE_SEARCH_API_KEY is set. Use only public links. Site access and permission to republish photos are separate issues. Review source terms before public reuse.


References
https://huggingface.co/unsloth/Qwen3-8B-GGUF/blob/main/Qwen3-8B-Q4_K_M.gguf
https://huggingface.co/unsloth/Qwen3-8B-unsloth-bnb-4bit
https://unsloth.ai/docs/basics/api
https://unsloth.ai/docs/new/studio/start
https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/blob/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
https://github.com/ggml-org/llama.cpp/attestations/77309344
https://nodejs.org/en/blog/release/v24.24.0
https://www.renfert.com/en/products/instruments/mixing-trays/lay-art-crystal
https://www.renfert.com/en/products/instruments/mixing-trays/lay-art-oasis
https://www.renfert.com/en/products/instruments/mixing-trays/lay-art-tropic
