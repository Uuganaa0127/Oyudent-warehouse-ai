# Oyudent Warehouse AI

Windows desktop assistant for researching supplier pages, checking product photos and packaging, preparing Mongolian and English descriptions, and learning from approved corrections.

## Install on another PC

1. Open [Windows installer builds](https://github.com/Uuganaa0127/Oyudent-warehouse-ai/actions/workflows/windows.yml). Choose a successful run on main, or select **Run workflow**.
2. Download **Oyudent-Warehouse-Windows-x64** from the run summary. Extract all files, close older Warehouse windows and run the MSI. Open **Oyudent Warehouse** from Start.
3. On a trusted PC, run **Connect-GitHub.cmd** and sign in with an authorized GitHub account. The helper checks the private repository and leaves the actual transfer to Warehouse. Restart the app if you installed GitHub CLI.
4. Select **Learning → Transfer → Get from GitHub**. Check the preview and source. Click **Import to this PC** only for a trusted snapshot.

See [Start-Here.txt](Start-Here.txt) for setup details. The unsigned Windows x64 installer includes the WebView2 SDK libraries. Install Microsoft Edge WebView2 Runtime for the integrated browser. First launch uses local Node.js or downloads a verified copy. Editing and approval work without a GPU.

## Keep learning data private

This public repository contains only software, tests and build instructions. Windows builds have read-only source access and never access the private backup. The data repository is deliberately restricted by owner, name, numeric ID, main branch and private visibility. Neither the workflow nor this application asks for a token in the product editor.

On each trusted PC select **Learning → Transfer → Enable auto-sync** once. This immediately syncs the two libraries. A successful training run sends approved records, corrections, glossary terms, product photos and completed adapters to the private repository. Open PCs check for shared changes every three minutes. Use **Sync now** to send corrections without training or fetch a new version immediately. Automatic sync never loads a new adapter for you.

Changes to different products are combined. When both PCs change the same record or term, choose the version to keep in Transfer. The app checks that your choices still match the versions you reviewed. Drafts stay on their original PC. Deletions do not propagate. Existing adapters cannot be overwritten. If a barcode or REF matches a different product, fix the duplicate before retrying. Offline failures keep the local training output and retry on the next check.

Keep this option off for manual transfer. **Get from GitHub** previews a snapshot and skips existing records. **Back up to GitHub** replaces the shared snapshot after confirmation. Earlier snapshots remain in private Git history. Never include private data in public commits, artifacts or logs.

For inference with a saved adapter, install Unsloth Studio and use **Learning → Models → Prepare base → Load model**. Qwen3 4B and 8B adapters require their respective base models. Start with 4B on an 8 GB GPU. The 8B training profile checks for 9 GiB of free GPU memory. Local training downloads model weights separately.

## Develop and test

Use 64-bit Windows, PowerShell 7, Node.js 24, .NET Framework 4.8 and NuGet CLI. No npm install is needed.

```powershell
Set-Location app
node --test
Set-Location ..
./desktop/Build.ps1 -CheckDesktop
```

The build restores the pinned Microsoft WebView2 package from NuGet. For an offline build, pass `-WebViewDirectory` with the matching .NET Framework SDK DLLs and the x64 loader. The MSI is written to `desktop/Oyudent-Warehouse-2.8.1.msi`. The local desktop check needs the WebView2 Runtime. CI uses the Windows Server build agent, omits desktop-only OCR and PDF integration cases, and checks MSI installation planning without installing the product.

For the browser interface run `app/Start-Warehouse.cmd`. See [application notes](app/README.txt) for supplier search, PDF extraction, label reading and local model setup. Always review source facts, translations, product codes and photos before approval.

