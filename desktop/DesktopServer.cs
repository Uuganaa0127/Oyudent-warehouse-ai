using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class DesktopServer : IDisposable
{
    const string Endpoint = "http://127.0.0.1:8787/api/state";
    const string Layout = "Oyudent-Warehouse-Agent-v2";
    const string InUse = "Port 8787 is busy. Close the older Warehouse window or the other application using it, then try again.";
    readonly object gate = new object();
    readonly object ensureGate = new object();
    readonly object logGate = new object();
    readonly ManualResetEventSlim listening = new ManualResetEventSlim(false);
    readonly StringBuilder log = new StringBuilder();
    Process ownedProcess;
    bool disposed;
    volatile bool connected, legacy;
    volatile string folder = "", status = "Not connected", serverRoot = "";

    public DesktopServer() {}
    public bool Owned { get { lock (gate) return ownedProcess != null; } }
    public bool Connected { get { return connected; } }
    public bool Legacy { get { return legacy; } }
    public string Folder { get { return folder; } }
    public string Status { get { return status; } }
    public string ServerRoot { get { return serverRoot; } }
    public string LogText { get { lock (logGate) return log.ToString(); } }

    void Note(string text)
    {
        if (String.IsNullOrWhiteSpace(text)) return;
        lock (logGate)
        {
            log.AppendLine(text.Trim());
            if (log.Length > 16384) log.Remove(0, log.Length - 16384);
        }
    }

    void CheckOpen()
    {
        lock (gate) if (disposed) throw new ObjectDisposedException("DesktopServer");
    }

    static bool Local(string path)
    {
        return !String.IsNullOrWhiteSpace(path) && path.Length >= 3 &&
            Char.IsLetter(path[0]) && path[1] == ':' && path[2] == '\\';
    }

    static string DataPath(string root)
    {
        return SelectDataPath(root, Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));
    }

    // Preserve the one existing library in place. A 2.1 installation that already
    // used a Downloads library will have no Products.json under its own app root.
    static string SelectDataPath(string root, string user)
    {
        root = Path.GetFullPath(root).TrimEnd('\\');
        var candidates = new List<string[]> { new [] { root } };
        if (String.Equals(Path.GetFileName(root), "App-2.8.2", StringComparison.OrdinalIgnoreCase)){
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.8.1") });
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.8.0") });
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.7.0") });
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.6.0") });
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.5.0") });
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.4.0") });
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.3.0") });
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.2.0") });
            candidates.Add(new [] { Path.Combine(Path.GetDirectoryName(root), "App-2.1.0") });
        }
        if (Local(user))
        {
            string downloads = Path.Combine(user, "Downloads", Layout);
            candidates.Add(new [] { downloads, Path.Combine(downloads, Layout) });
            candidates.Add(new [] { downloads });
        }
        foreach (var paths in candidates)
        {
            string oldRoot = paths[paths.Length - 1];
            string candidate = Path.Combine(oldRoot, "Product-data");
            string file = Path.Combine(candidate, "Products.json");
            if (oldRoot != root && !File.Exists(file)) continue;
            foreach (string path in new List<string>(paths) { candidate, file })
                if ((Directory.Exists(path) || File.Exists(path)) &&
                    (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("The existing product library is a linked location. Open the original Warehouse folder directly.");
            if (File.Exists(file)) return candidate;
        }
        return Path.Combine(root, "Product-data");
    }

    // Null means no listener. A busy or unrelated service must never be treated as Warehouse.
    static string Probe(out string root, out bool isLegacy)
    {
        root = null;
        isLegacy = false;
        HttpWebRequest req = (HttpWebRequest)WebRequest.Create(Endpoint);
        req.Method = "GET";
        req.Proxy = null;
        req.AllowAutoRedirect = false;
        req.KeepAlive = false;
        req.Timeout = 3500;
        req.ReadWriteTimeout = 5000;
        try
        {
            using (HttpWebResponse response = (HttpWebResponse)req.GetResponse())
            {
                const int max = 48 * 1024 * 1024;
                if (response.StatusCode != HttpStatusCode.OK ||
                    !response.ContentType.StartsWith("application/json", StringComparison.OrdinalIgnoreCase) ||
                    response.ContentLength > max) throw new IOException(InUse);
                var text = new StringBuilder();
                using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    var block = new char[8192];
                    int got;
                    while ((got = reader.Read(block, 0, block.Length)) > 0)
                    {
                        if (text.Length + got > max) throw new IOException("The Warehouse response exceeds the desktop size limit.");
                        text.Append(block, 0, got);
                    }
                }
                var parser = new JavaScriptSerializer { MaxJsonLength = max, RecursionLimit = 40 };
                var state = parser.DeserializeObject(text.ToString()) as Dictionary<string, object>;
                Guid token;
                if (state == null || !state.ContainsKey("records") || !(state["records"] is object[]) ||
                    !state.ContainsKey("sample") || !state.ContainsKey("stats") ||
                    !state.ContainsKey("provider") || !state.ContainsKey("batch") ||
                    !state.ContainsKey("token") || !Guid.TryParse(state["token"] as string, out token) ||
                    !state.ContainsKey("folder")) throw new IOException(InUse);
                var example = state["sample"] as Dictionary<string, object>;
                var stats = state["stats"] as Dictionary<string, object>;
                if (example == null || !example.ContainsKey("mnName") || !example.ContainsKey("ref") ||
                    stats == null || !stats.ContainsKey("train") || !stats.ContainsKey("eval") ||
                    !stats.ContainsKey("groups")) throw new IOException(InUse);
                string path = state["folder"] as string;
                if (!Local(path)) throw new IOException(InUse);
                path = Path.GetFullPath(path).TrimEnd('\\');
                if (!String.Equals(Path.GetFileName(path), "Product-data", StringComparison.OrdinalIgnoreCase))
                    throw new IOException(InUse);
                object declared;
                if (state.TryGetValue("serverRoot", out declared) && Local(declared as string))
                    root = Path.GetFullPath((string)declared);
                object version;
                isLegacy = !state.TryGetValue("desktopVersion", out version) ||
                    !String.Equals(version as string, "2.8.2", StringComparison.Ordinal);
                return path;
            }
        }
        catch (WebException ex)
        {
            if (ex.Response != null) ex.Response.Close();
            var code = ex.InnerException as System.Net.Sockets.SocketException;
            if (ex.Status == WebExceptionStatus.ConnectFailure && code != null &&
                code.SocketErrorCode == System.Net.Sockets.SocketError.ConnectionRefused) return null;
            if (ex.Status == WebExceptionStatus.Timeout || ex.Status == WebExceptionStatus.ReceiveFailure ||
                ex.Status == WebExceptionStatus.ConnectionClosed || ex.Status == WebExceptionStatus.ConnectFailure)
                throw new TimeoutException("The local warehouse at 127.0.0.1:8787 did not respond. Check the startup details and click Refresh checks.", ex);
            throw new IOException(InUse, ex);
        }
        catch (ArgumentException ex) { throw new IOException(InUse, ex); }
        catch (InvalidOperationException ex) { throw new IOException(InUse, ex); }
    }

    static ProcessStartInfo Hidden(string exe, string args, string root)
    {
        return new ProcessStartInfo(exe, args) {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden, RedirectStandardOutput = true,
            RedirectStandardError = true, RedirectStandardInput = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
    }

    string FindNode(string root)
    {
        var info = Hidden(Path.Combine(Environment.SystemDirectory, "cmd.exe"),
            "/d /u /v:off /c \"call Find-Node.cmd && set OY_NODE\"", root);
        info.StandardOutputEncoding = Encoding.Unicode;
        info.EnvironmentVariables.Remove("OY_NODE");
        using (var p = Process.Start(info))
        {
            p.StandardInput.Close();
            var output = p.StandardOutput.ReadToEndAsync();
            var errors = p.StandardError.ReadToEndAsync();
            var clock = Stopwatch.StartNew();
            while (!p.WaitForExit(250))
            {
                lock (gate)
                    if (!disposed && clock.Elapsed.TotalSeconds < 180) continue;
                try { p.Kill(); } catch (InvalidOperationException) { }
                CheckOpen();
                throw new IOException("Node setup timed out. Install Node.js 24 and retry.");
            }
            if (!Task.WaitAll(new Task[] {output, errors}, 4000))
                throw new IOException("The Node launcher did not finish. Please retry.");
            if (p.ExitCode == 0)
                foreach (string line in output.Result.Split(new [] {'\r','\n'}, StringSplitOptions.RemoveEmptyEntries))
                {
                    if (!line.StartsWith("OY_NODE=", StringComparison.OrdinalIgnoreCase)) continue;
                    string file = line.Substring(8).Trim();
                    if (Local(file) && File.Exists(file) &&
                        (Path.GetFileName(file).Equals("node.exe", StringComparison.OrdinalIgnoreCase) ||
                         Path.GetFileName(file).Equals("node-v24.24.0.exe", StringComparison.OrdinalIgnoreCase))) return file;
                }
            Note(output.Result);
            Note(errors.Result);
            throw new IOException("Node.js could not start. Check your connection or install Node.js 24 LTS, then retry.");
        }
    }

    void StartNode(string root, string node, string data)
    {
        var info = Hidden(node, "warehouse.mjs", root);
        info.EnvironmentVariables["OY_DESKTOP_HOST"] = "1";
        info.EnvironmentVariables["OY_DESKTOP_DATA"] = data;
        var p = new Process { StartInfo = info };
        listening.Reset();
        p.OutputDataReceived += delegate(object o, DataReceivedEventArgs e) {
            if (e.Data == "OY-WAREHOUSE-READY") listening.Set();
            else Note(e.Data);
        };
        p.ErrorDataReceived += delegate(object o, DataReceivedEventArgs e) { Note(e.Data); };
        p.Exited += delegate {
            lock (gate)
                if (ReferenceEquals(ownedProcess, p))
                {
                    connected = false;
                    legacy = false;
                    if (!disposed) status = "Warehouse stopped";
                }
        };
        lock (gate)
        {
            CheckOpen();
            if (!p.Start()) { p.Dispose(); throw new IOException("Unable to start Warehouse."); }
            ownedProcess = p;
            p.EnableRaisingEvents = true;
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
        }
    }

    bool Attach(string packagedRoot)
    {
        string declared;
        bool isLegacy;
        string path = Probe(out declared, out isLegacy);
        if (path == null) return false;
        lock (gate)
        {
            CheckOpen();
            if (ownedProcess != null && ownedProcess.HasExited)
                throw new IOException("Warehouse exited unexpectedly. Check the startup log.");
            folder = path;
            serverRoot = ownedProcess != null ? packagedRoot : (declared ?? Path.GetDirectoryName(path));
            legacy = isLegacy;
            status = isLegacy ? "Connected to an earlier Warehouse service" :
                ownedProcess != null ? "Running locally" : "Connected to existing Warehouse";
            connected = true;
        }
        return true;
    }

    void EnsureCore(string packagedRoot)
    {
        lock (ensureGate)
        {
            CheckOpen();
            try
            {
                string root = Path.GetFullPath(packagedRoot);
                status = "Checking Warehouse";
                lock (gate)
                {
                    if (ownedProcess != null && ownedProcess.HasExited)
                    {
                        ownedProcess.Dispose();
                        ownedProcess = null;
                    }
                }
                try { if (Attach(root)) return; }
                catch (TimeoutException) { if (Attach(root)) return; }
                connected = false;
                legacy = false;
                if (!Owned)
                {
                    if (!File.Exists(Path.Combine(root, "Find-Node.cmd")) ||
                        !File.Exists(Path.Combine(root, "warehouse.mjs")))
                        throw new IOException("The Warehouse package is incomplete. Restore the full application folder.");
                    serverRoot = root;
                    folder = DataPath(root);
                    status = "Preparing Node.js";
                    string node = FindNode(root);
                    CheckOpen();
                    // A previous version may have finished starting during runtime setup.
                    if (Attach(root)) return;
                    status = "Opening Warehouse";
                    StartNode(root, node, folder);
                }
                var clock = Stopwatch.StartNew();
                while (clock.Elapsed.TotalSeconds < 35)
                {
                    CheckOpen();
                    lock (gate)
                    {
                        if (ownedProcess != null && ownedProcess.HasExited)
                            throw new IOException("Warehouse exited during startup. Check the startup log.");
                    }
                    if (!listening.Wait(180)) continue;
                    try { if (Attach(root)) return; }
                    catch (TimeoutException) {
                        if (clock.Elapsed.TotalSeconds > 31) throw;
                        status = "Waiting for the local warehouse to respond";
                    }
                    Thread.Sleep(180);
                }
                throw new IOException("Warehouse did not finish starting. Check the startup log.");
            }
            catch (Exception ex)
            {
                connected = false;
                legacy = false;
                lock (gate) if (!disposed) status = ex.Message;
                Note(ex.Message);
                StopOwned();
                throw;
            }
        }
    }

    public async Task EnsureAsync(string packagedRoot)
    {
        await Task.Run(() => EnsureCore(packagedRoot)).ConfigureAwait(false);
    }

    void StopOwned()
    {
        Process p;
        lock (gate) { p = ownedProcess; ownedProcess = null; }
        if (p == null) return;
        try
        {
            if (!p.HasExited)
            {
                try { p.StandardInput.WriteLine("STOP"); p.StandardInput.Flush(); }
                catch (IOException) {}
                try { p.StandardInput.Close(); } catch (IOException) {}
                if (!p.WaitForExit(4500))
                {
                    p.Kill();
                    p.WaitForExit(1200);
                }
            }
        }
        catch (InvalidOperationException) {}
        catch (System.ComponentModel.Win32Exception ex) { Note(ex.Message); }
        finally { p.Dispose(); }
    }

    public void Dispose()
    {
        lock (gate)
        {
            if (disposed) return;
            disposed = true;
            connected = false;
            legacy = false;
            status = "Closed";
        }
        StopOwned();
    }
}
