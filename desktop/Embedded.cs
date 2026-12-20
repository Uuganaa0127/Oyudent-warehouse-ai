using System;
using System.IO;
using System.Diagnostics;
using System.Collections.Generic;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

internal sealed class Embedded : IDisposable
{
    WebView2 view;
    bool disposed;
    const string Home = "http://127.0.0.1:8787/";
    const string SecurityHeaders =
        "Cache-Control: no-store\r\n" +
        "Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'\r\n" +
        "X-Content-Type-Options: nosniff\r\n" +
        "Referrer-Policy: no-referrer\r\n" +
        "Cross-Origin-Resource-Policy: same-origin";

    // Match the complete URL exactly. Only these application files can be
    // served from the new package. The running service still owns all data.
    static readonly Dictionary<string,string> Routes =
        new Dictionary<string,string>(StringComparer.Ordinal) {
            {Home, "index.html"},
            {Home+"app.js", "warehouse.js"},
            {Home+"common.js", "common.js"},
            {Home+"quality.js", "quality.js"},
            {Home+"library.js", "library.js"},
            {Home+"gallery.js", "gallery.js"},
            {Home+"brand.js", "brand.js"},
            {Home+"pdf.js", "pdf.js"},
            {Home+"pack.js", "pack.js"},
            {Home+"renderer.js", "renderer.js"},
            {Home+"search.js", "search.js"},
            {Home+"source.js", "source.js"},
            {Home+"crop.js", "crop.js"},
            {Home+"crop.css", "crop.css"},
            {Home+"paste.js", "paste.js"},
            {Home+"paste.css", "paste.css"},
            {Home+"learning.js", "learning.js"},
            {Home+"exporter.js", "exporter.js"},
            {Home+"style.css", "style.css"},
            {Home+"review.css", "review.css"},
            {Home+"brand.css", "brand.css"},
            {Home+"library.css", "library.css"},
            {Home+"pdf.css", "pdf.css"},
            {Home+"pack.css", "pack.css"},
            {Home+"search.css", "search.css"},
            {Home+"learning.css", "learning.css"},
            {Home+"exporter.css", "exporter.css"},
            {Home+"gallery.css", "gallery.css"}
        };

    static string StaticFile(string method, string url)
    {
        string name;
        return method == "GET" && url != null && Routes.TryGetValue(url, out name) ? name : null;
    }

    static string Headers(string name)
    {
        string mime = name == "index.html" ? "text/html" :
            name.EndsWith(".css", StringComparison.Ordinal) ? "text/css" : "text/javascript";
        return "Content-Type: " + mime + "; charset=utf-8\r\n" + SecurityHeaders;
    }

    static byte[] ReadAsset(string directory, string name)
    {
        string path = Path.Combine(directory, name);
        if ((File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0 ||
            (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("Warehouse interface files must be inside the application folder.");
        if (name != "index.html") return File.ReadAllBytes(path);
        return Encoding.UTF8.GetBytes(File.ReadAllText(path, Encoding.UTF8)
            .Replace("@MODE@", "warehouse").Replace("@TITLE@", "Oyudent \u00b7 Warehouse Assistant"));
    }

    static void UsePackagedInterface(CoreWebView2 core, CoreWebView2Environment environment)
    {
        string directory = Path.Combine(Program.Package, "public");
        var files = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        foreach (var route in Routes)
        {
            files.Add(route.Value, ReadAsset(directory, route.Value));
            core.AddWebResourceRequestedFilter(route.Key, CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.Document);
        }
        core.WebResourceRequested += (o,e) => {
            string name = StaticFile(e.Request.Method, e.Request.Uri);
            if (name == null) return;
            e.Response = environment.CreateWebResourceResponse(
                new MemoryStream(files[name], false), 200, "OK", Headers(name));
        };
    }

    static bool? DirtyMessage(string source, string json)
    {
        if (source != Home) return null;
        if (json == "\"dirty\"") return true;
        if (json == "\"clean\"") return false;
        return null;
    }
    static void NotifyHost(string source, string json, Action<bool> dirty, Action<bool> importing, Action<bool> learning)
    {
        if (source != Home) return;
        if (json == "\"batch-running\"" || json == "\"batch-complete\"") {
            if (importing != null) importing(json == "\"batch-running\"");
            return;
        }
        if (json == "\"learning-running\"" || json == "\"learning-complete\"") {
            if (learning != null) learning(json == "\"learning-running\"");
            return;
        }
        bool? value = DirtyMessage(source, json);
        if (value.HasValue && dirty != null) dirty(value.Value);
    }
    bool picking;
    async void Browse(CoreWebView2 core,string raw){
        if(picking||disposed||raw.Length>12000)return;
        string key=null;
        try{
            var data=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<Dictionary<string,string>>(raw);
            string url,mode,draft=null;
            if(!data.TryGetValue("id",out key)||!GuidPattern(key)||!data.TryGetValue("url",out url)||
               !data.TryGetValue("mode",out mode)||!(mode=="catalog"||mode=="product"||mode=="photo"||mode=="spell")||
               !SourceBrowser.Allowed(url))return;
            if(mode=="spell" && (!data.TryGetValue("draft",out draft)||!SourceBrowser.ValidDraft(url,draft)))return;
            picking=true;
            await System.Windows.Threading.Dispatcher.Yield();
            if(disposed||core.Source!=Home)return;
            var result=await SourceBrowser.Pick(Window.GetWindow(view),url,mode,draft);
            if(!disposed&&core.Source==Home)core.PostWebMessageAsString(key+"\n"+(result??"null"));
        } catch{
            try{if(GuidPattern(key)&&!disposed&&core.Source==Home)core.PostWebMessageAsString(key+"\n{\"failed\":true}");}catch{}
        } finally{picking=false;}
    }
    static bool GuidPattern(string id){
        Guid temp;
        return !String.IsNullOrEmpty(id)&&Guid.TryParseExact(id,"D",out temp);
    }
    static async Task AwaitReady(Task task){
        if(await Task.WhenAny(task,Task.Delay(14000))!=task)
            throw new TimeoutException("The embedded browser did not start in time.");
        await task;
    }
    static bool inside(Uri uri){
        return uri!=null&&uri.Scheme=="http"&&uri.Host=="127.0.0.1"&&uri.Port==8787&&uri.UserInfo=="";
    }
    public async Task Start(Grid host,string folder,string sdk,Action<string> failed,bool legacy,Action<bool> dirty,Action<bool> importing=null,Action<bool> learning=null)
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(sdk);
        var create=CoreWebView2Environment.CreateAsync(null,folder,null);
        await AwaitReady(create);
        if(disposed)return;
        var env=await create;
        view=new WebView2();
        host.Children.Add(view);
        await AwaitReady(view.EnsureCoreWebView2Async(env));
        if(disposed)return;
        var core=view.CoreWebView2;
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.IsStatusBarEnabled=false;
        core.Settings.AreHostObjectsAllowed=false;
        core.Settings.IsPasswordAutosaveEnabled=false;
        core.Settings.IsGeneralAutofillEnabled=false;
        core.Settings.IsWebMessageEnabled=true;
        core.WebMessageReceived+=(o,e)=>{
          if(disposed||e.Source!=Home)return;
          if(!legacy&&e.WebMessageAsJson.StartsWith("{",StringComparison.Ordinal))Browse(core,e.WebMessageAsJson);
          else NotifyHost(e.Source,e.WebMessageAsJson,dirty,importing,learning);
        };
        if(legacy)UsePackagedInterface(core,env);
        core.NavigationStarting+=(o,e)=>{
          Uri uri;
          if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out uri)||!inside(uri)) e.Cancel=true;
        };
        core.NewWindowRequested+=(o,e)=>{
          e.Handled=true;
          Uri uri;
          if(!e.IsUserInitiated||!Uri.TryCreate(e.Uri,UriKind.Absolute,out uri))return;
          if((uri.Scheme=="https"&&uri.UserInfo=="")||(inside(uri)&&uri.AbsolutePath.StartsWith("/photos/",StringComparison.Ordinal))){
            try{Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});}catch{}
          }
        };
        core.NavigationCompleted+=(o,e)=>{if(!e.IsSuccess&&e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)failed("The product library window did not load. Open the library in your browser or refresh checks.");};
        core.Navigate(Home);
    }
    public void Dispose(){if(!disposed&&view!=null)view.Dispose();disposed=true;}
}
