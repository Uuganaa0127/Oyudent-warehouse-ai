using System;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// .NET Framework 4.5+ / C# 5. Reference System.Web.Extensions.dll.
internal sealed class DesktopChecks
{
    public bool Online, TranslatorReady, Importing;
    public int Products, Drafts, Approved, Photos, Training, Evaluation, BatchDone, BatchTotal;
    public string Model = "", Gpu = "", Memory = "", Folder = "", Error = "";

    const string Origin = "http://127.0.0.1:8787";
    const int CheckTimeout = 6500;
    const int MaxReplyBytes = 64 * 1024 * 1024;

    // Read only the small subset of the warehouse response displayed on the desktop.
    sealed class Snapshot
    {
        public string token { get; set; }
        public string folder { get; set; }
        public string provider { get; set; }
        public string model { get; set; }
        public Product[] records { get; set; }
        public Split stats { get; set; }
        public Batch batch { get; set; }
    }
    sealed class Product
    {
        public string approved { get; set; }
        public Photo[] photos { get; set; }
    }
    sealed class Photo { public string file { get; set; } }
    sealed class Split { public int train { get; set; } public int eval { get; set; } }
    sealed class Batch
    {
        public bool running { get; set; }
        public int done { get; set; }
        public int total { get; set; }
    }
    sealed class Hardware { public string gpu { get; set; } }
    sealed class ModelStatus { public bool online { get; set; } }
    sealed class Translation { public string en { get; set; } public string mn { get; set; } }

    // Only contact the local service. Never forward the session header to redirects or proxies.
    static T Request<T>(CancellationToken cancel, string token, object body, int timeout) where T : class
    {
        cancel.ThrowIfCancellationRequested();
        var request = (HttpWebRequest)WebRequest.Create(Origin + (body == null ? "/api/state" : "/api"));
        request.Proxy = null;
        request.AllowAutoRedirect = false;
        request.Timeout = request.ReadWriteTimeout = timeout;
        request.Accept = "application/json";
        var json = new JavaScriptSerializer { MaxJsonLength = MaxReplyBytes };
        using (cancel.Register(request.Abort))
        {
            if (body != null)
            {
                request.Method = "POST";
                request.ContentType = "application/json";
                request.Headers["Origin"] = Origin;
                request.Headers["X-Local-Token"] = token;
                byte[] payload = Encoding.UTF8.GetBytes(json.Serialize(body));
                request.ContentLength = payload.Length;
                using (var stream = request.GetRequestStream())
                    stream.Write(payload, 0, payload.Length);
            }
            try
            {
                using (var response = (HttpWebResponse)request.GetResponse())
                using (var input = response.GetResponseStream())
                using (var bytes = new MemoryStream())
                {
                    if (response.StatusCode != HttpStatusCode.OK || response.ContentLength > MaxReplyBytes)
                        throw new InvalidDataException();
                    var buffer = new byte[16384];
                    int read;
                    while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        cancel.ThrowIfCancellationRequested();
                        if (bytes.Length + read > MaxReplyBytes) throw new InvalidDataException();
                        bytes.Write(buffer, 0, read);
                    }
                    string text = Encoding.UTF8.GetString(bytes.GetBuffer(), 0, (int)bytes.Length);
                    var data = json.Deserialize<T>(text);
                    if (data == null) throw new InvalidDataException();
                    return data;
                }
            }
            catch (WebException ex)
            {
                if (ex.Response != null) ex.Response.Dispose();
                throw;
            }
        }
    }

    static Snapshot State(CancellationToken cancel)
    {
        Snapshot s = Request<Snapshot>(cancel, null, null, CheckTimeout);
        if (s.records == null || String.IsNullOrWhiteSpace(s.token) || String.IsNullOrWhiteSpace(s.folder))
            throw new InvalidDataException();
        return s;
    }

    static T Probe<T>(CancellationToken cancel, string token, string action) where T : class
    {
        try { return Request<T>(cancel, token, new { action = action }, CheckTimeout); }
        catch (Exception) { return null; }
    }

    public static async Task<DesktopChecks> ReadAsync()
    {
        var result = new DesktopChecks();
        using (var deadline = new CancellationTokenSource(CheckTimeout))
        {
            var cancel = deadline.Token;
            Snapshot state;
            try { state = await Task.Run(() => State(cancel)).ConfigureAwait(false); }
            catch (Exception)
            {
                result.Error = cancel.IsCancellationRequested
                    ? "The local warehouse service did not respond in time."
                    : "Warehouse service unavailable. Start the warehouse agent and try again.";
                return result;
            }
            result.Online = true;
            result.Folder = state.folder;
            result.Model = String.IsNullOrWhiteSpace(state.provider) ? (state.model ?? "")
                : String.IsNullOrWhiteSpace(state.model) ? state.provider : state.provider + " / " + state.model;
            foreach (var item in state.records)
            {
                if (item == null) continue;
                result.Products++;
                if (!String.IsNullOrWhiteSpace(item.approved)) result.Approved++;
                if (item.photos == null) continue;
                foreach (var photo in item.photos)
                    if (photo != null && !String.IsNullOrWhiteSpace(photo.file)) result.Photos++;
            }
            result.Drafts = result.Products - result.Approved;
            if (state.stats != null)
            {
                result.Training = state.stats.train;
                result.Evaluation = state.stats.eval;
            }
            if (state.batch != null)
            {
                result.Importing = state.batch.running;
                result.BatchDone = state.batch.done;
                result.BatchTotal = state.batch.total;
            }
            var hardware = Task.Run(() => Probe<Hardware>(cancel, state.token, "hardware"));
            var model = Task.Run(() => Probe<ModelStatus>(cancel, state.token, "model"));
            var status = await model.ConfigureAwait(false);
            var card = await hardware.ConfigureAwait(false);
            result.TranslatorReady = status != null && status.online;
            if (card != null && !String.IsNullOrWhiteSpace(card.gpu))
            {
                // gpu.mjs returns "name · free / total MiB free · driver ...".
                var parts = card.gpu.Split('\u00b7');
                result.Gpu = parts[0].Trim();
                if (parts.Length > 1) result.Memory = parts[1].Trim();
            }
            else result.Error = "GPU status unavailable.";
            if (status == null) result.Error = (result.Error + " Translator status unavailable.").Trim();
            return result;
        }
    }

    // Explicit user action only. The translate endpoint neither saves nor approves the result.
    public static async Task<string> TestTranslationAsync()
    {
        Snapshot state;
        using (var deadline = new CancellationTokenSource(CheckTimeout))
        {
            try { state = await Task.Run(() => State(deadline.Token)).ConfigureAwait(false); }
            catch (Exception) { throw new InvalidOperationException("Start the local warehouse agent before testing translation."); }
        }
        const int generationTimeout = 160000;
        var input = new {
            action = "translate", fresh = true, title = "Glass mixing tray",
            source = "This glass mixing tray is 220 mm wide."
        };
        Translation translated;
        using (var deadline = new CancellationTokenSource(generationTimeout))
        {
            try
            {
                translated = await Task.Run(() => Request<Translation>(deadline.Token, state.token,
                    input, generationTimeout)).ConfigureAwait(false);
            }
            catch (Exception)
            {
                throw new InvalidOperationException(deadline.IsCancellationRequested
                    ? "Translation timed out. Check that the local model is running and retry."
                    : "Translation failed. Check that the local translator is installed and a model is loaded.");
            }
        }
        if (String.IsNullOrWhiteSpace(translated.en) || String.IsNullOrWhiteSpace(translated.mn))
            throw new InvalidOperationException("The local model did not return both English and Mongolian text.");
        return "English\r\n" + translated.en.Trim() + "\r\n\r\nMongolian\r\n" + translated.mn.Trim();
    }
}
