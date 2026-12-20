using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

internal static class SourceBrowser
{
    static readonly Regex Host = new Regex(@"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$");
    static readonly Regex Local = new Regex(@"(?:^|\.)(?:local|internal|localhost|lan|home|intranet|corp|test|onion|invalid|arpa|localdomain)$");
    static readonly Regex Google = new Regex(@"(?:^|\.)(?:google|googleimages|googleusercontent|googleapis|gstatic|googleweblight|googleadservices|googlesyndication|goog|googlevideo|googletranslate)\.");
    static readonly Regex PrivateLink = new Regex(@"(?:[?&](?:[^&=]*(?:token|password|secret|signature|session|credential|api[_-]?key)|auth|code|key|sig|sid|jwt|passwd)=)|(?:^|/)(?:login|signin|sign-in|account|checkout|password|oauth2?)(?:/|[?#]|$)",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);

    public static bool Allowed(string url)
    {
        Uri u;
        if (String.IsNullOrWhiteSpace(url) || url.Length>8192 || !url.StartsWith("https://",StringComparison.OrdinalIgnoreCase)
            || Regex.IsMatch(url,@"[\s\\\x00-\x1F\x7F]") || !Uri.TryCreate(url,UriKind.Absolute,out u) ||
            !u.IsDefaultPort || u.UserInfo.Length!=0 || u.HostNameType!=UriHostNameType.Dns || u.IsLoopback) return false;
        string h=u.Host.ToLowerInvariant();
        string authority=url.Substring(8).Split('/','?','#')[0];
        return h.Length<=253 && Host.IsMatch(h) && !Local.IsMatch(h) &&
            (authority.Equals(h,StringComparison.OrdinalIgnoreCase) || authority.Equals(h+":443",StringComparison.OrdinalIgnoreCase));
    }
    public static bool CanImport(string url)
    {
        return Allowed(url) && url.Length<=2048 && !Google.IsMatch(new Uri(url).Host.ToLowerInvariant()) && !PrivateLink.IsMatch(Uri.UnescapeDataString(url));
    }
    static bool PublicIP(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip=ip.MapToIPv4();
        var a=ip.GetAddressBytes();
        if(a.Length==16) return (a[0]&224)==32 && !(a[0]==32 && (a[1]==2 || (a[1]==1 && (a[2]<2 || (a[2]==13 && a[3]==184)))));
        int x=a[0], y=a[1], z=a[2];
        return x>0 && x<224 && x!=10 && x!=127 && !(x==100 && y>=64 && y<=127) &&
            !(x==169 && y==254) && !(x==172 && y>=16 && y<=31) &&
            !(x==192 && (y==168 || (y==0 && (z==0 || z==2)) || (y==88 && z==99))) &&
            !(x==198 && (y==18 || y==19 || (y==51 && z==100))) && !(x==203 && y==0 && z==113);
    }
    static async Task<bool> PublicHost(string name)
    {
        try {
            var lookup=Dns.GetHostAddressesAsync(name);
            if(await Task.WhenAny(lookup,Task.Delay(6000))!=lookup)return false;
            var addresses=await lookup;
            return addresses.Length>0 && Array.TrueForAll(addresses,PublicIP);
        }catch{return false;}
    }

    // Read only on an explicit click. Build text for the warehouse's static parser.
    // Never clone live elements, execute imported markup, or copy form values.
    internal const string Script = @"(() => {
      if (location.protocol!=='https:' || /(?:^|\.)(?:google|googleimages|googleusercontent|googleapis|gstatic|googleweblight|googleadservices|googlesyndication|goog|googlevideo|googletranslate)\./i.test(location.hostname)) return null;
      const omit='input,textarea,select,button,form,option,iframe,embed,object,noscript,template,svg,canvas,style,[contenteditable],[hidden],[role=textbox]';
      const esc=v=>String(v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/""/g,'&quot;');
      const secret=/(?:password|passwd|token|secret|signature|session|cookie|credential|api[_-]?key|^auth$|^sid$|^key$|^code$|^sig$|^jwt$)/i;
      function link(raw){
        if(!raw || raw.length>2048) return '';
        try{
          const u=new URL(raw,document.baseURI);
          if(u.protocol!=='https:' || u.username || u.password || u.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) || /\.(?:local|internal|localhost|lan|home|intranet|corp|test|onion|invalid|arpa|localdomain)$/.test(u.hostname))return '';
          u.hash='';
          for(const k of u.searchParams.keys())if(secret.test(k))return '';
          return u.href.length<=2048?u.href:'';
        }catch{return ''}
      }
      const title=String(document.title||'').slice(0,300);
      const attr=(k,v)=>v?' '+k+'=""'+esc(v)+'""':'';
      let head='<title>'+esc(title)+'</title>', media='', body='', count=0;
      for(const e of document.querySelectorAll('meta[property],meta[name],meta[itemprop],script[type^=""application/ld+json"" i]')){
        if(++count>240)break;
        if(e.closest(omit))continue;
        let s='';
        if(e.tagName==='META'){
          const k=e.getAttribute('property')||e.getAttribute('name')||e.getAttribute('itemprop')||'';
          if(!/^(?:(?:og|twitter):(?:title|description|image(?::url|:secure_url|:src)?)|description|image|sku|brand|name)$/i.test(k))continue;
          const v=/image/i.test(k)?link(e.content):e.content.slice(0,5000);
          s='<meta'+attr(e.hasAttribute('property')?'property':e.hasAttribute('name')?'name':'itemprop',k)+attr('content',v)+'>';
        }else if(e.textContent.length<=230000){
          try{
            const obj=JSON.parse(e.textContent,(k,v)=>secret.test(k)?undefined:typeof v==='string' && /^(?:\w+:|\/\/)/.test(v) && /(?:\/\/[^/\s]*@|[?&][^=]*(?:token|secret|password|signature|session|key|credential)=)/i.test(v)?undefined:v);
            s='<script type=""application/ld+json"">'+JSON.stringify(obj).replace(/</g,'\\u003c')+'</script>';
          }catch{}
        }
        if(head.length+s.length<=250000)head+=s;
      }
      count=0;
      for(const e of document.querySelectorAll('img,source,picture source')){
        if(++count>1200 || media.length>=245000)break;
        if(e.closest(omit+',nav,aside,footer'))continue;
        let a='', c='', p=e.parentElement;
        for(let i=0;p && i<5;i++,p=p.parentElement)c+=' '+String(p.className||'').slice(0,80)+' '+String(p.id||'').slice(0,50);
        for(const k of ['class','alt','width','height','aria-label'])a+=attr(k,(e.getAttribute(k)||'').slice(0,180));
        a+=attr('src',link(e.currentSrc)||link(e.getAttribute('src')));
        for(const k of ['data-src','data-large_image','data-zoom-image','data-full','data-original','data-lazy-src'])a+=attr(k,link(e.getAttribute(k)));
        const sizes=[];
        for(const part of (e.getAttribute('srcset')||e.getAttribute('data-srcset')||'').slice(0,6000).split(',').slice(0,16)){
          const [url,desc]=part.trim().split(/\s+/), v=link(url);
          if(v && /^\d+(?:\.\d+)?[wx]$/.test(desc))sizes.push(v+' '+desc);
        }
        const href=link(e.closest('a[href]')?.getAttribute('href'));
        const img='<img'+a+attr('srcset',sizes.join(', '))+'>';
        const s='<div'+attr('class',c.trim())+'>'+(href?'<a'+attr('href',href)+'>'+img+'</a>':img)+'</div>';
        if(media.length+s.length<=250000)media+=s;
      }
      const cap=999900-head.length-media.length;
      count=0;
      function read(n,d){
        if(!n || d>64 || ++count>44000 || body.length>=cap)return;
        if(n.nodeType===3){body+=esc(n.nodeValue.slice(0,9000).replace(/\s+/g,' '));return}
        if(n.nodeType!==1 || n.matches(omit+',script,link,meta,nav,footer'))return;
        let tag=n.tagName.toLowerCase(), a='';
        if(!/^(?:p|section|header|main|article|h[1-6]|ul|ol|li|table|tbody|tr|td|th|dl|dt|dd|span|div|a|br|strong|em)$/.test(tag))tag='span';
        if(tag==='a')a+=attr('href',link(n.getAttribute('href')));
        for(const k of ['class','id','itemprop','title','aria-label'])a+=attr(k,(n.getAttribute(k)||'').slice(0,160));
        body+='<'+tag+a+'>';
        for(let ch=n.firstChild;ch && count<44000 && body.length<cap;ch=ch.nextSibling)read(ch,d+1);
        if(tag!=='br')body+='</'+tag+'>';
      }
      read(document.body,0);
      const range=getSelection();
      let selection='';
      if(range && range.rangeCount && !range.isCollapsed){
        const ancestor=range.getRangeAt(0).commonAncestorContainer;
        const el=ancestor.nodeType===1?ancestor:ancestor.parentElement;
        if(el && !el.closest(omit) && !el.querySelector(omit))selection=range.toString().slice(0,5000);
      }
      return {url:location.href,title,selection,html:head+media+body.slice(0,cap)};
    })()";

    static Brush Ink(string hex){return (Brush)new BrushConverter().ConvertFromString(hex);}
    static Button Control(string label,bool primary=false)
    {
        return new Button { Content=label, FontWeight=FontWeights.SemiBold, Cursor=Cursors.Hand,
            Background=Ink(primary?"#007A72":"#FFFFFF"), Foreground=Ink(primary?"#FFFFFF":"#163C40"),
            BorderBrush=Ink(primary?"#007A72":"#C9DDDA"), Padding=new Thickness(13,7,13,7), Margin=new Thickness(4,0,0,0) };
    }
    internal const string SpellUrl="https://spellcheck.mn/";
    internal static bool ValidDraft(string url,string draft){
        return url==SpellUrl && !String.IsNullOrWhiteSpace(draft) && draft.Length<=1200;
    }
    // Read and write plain text only in the visible spelling editor.
    internal const string Editor=@"if(location.href!=='https://spellcheck.mn/')return false;
        const fields=[...document.querySelectorAll('[contenteditable=true]')].filter(e=>e.offsetWidth);
        if(fields.length!==1)return false;
        const field=fields[0];";
    internal const string Fill=@"field.innerText=draft;
        field.dispatchEvent(new Event('input',{bubbles:true}));
        field.scrollIntoView({block:'center'});
        const button=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='Алдаа шалгах');
        if(button&&!button.disabled)button.click();
        return true;";
    public static async Task<string> Pick(Window owner,string url,string mode,string draft=null)
    {
        bool spell=mode=="spell" && ValidDraft(url,draft);
        if(!spell && mode!="product"&&mode!="catalog"&&mode!="photo")throw new ArgumentException("Unknown source mode.");
        if(!Allowed(url))throw new ArgumentException("Enter a public HTTPS address without credentials or a custom port.");
        bool photo=mode=="photo", closed=false, busy=false, ready=false;
        string result=null, pending=null;
        long revision=0;
        ulong navigation=0;
        var root=new DockPanel();
        var win=new Window { Title=spell?"Spellcheck.mn": "Oyudent Warehouse   /   Choose a "+mode, Owner=owner,
            WindowStartupLocation=WindowStartupLocation.CenterOwner, Width=Math.Min(1260,SystemParameters.WorkArea.Width*.95),
            Height=Math.Min(880,SystemParameters.WorkArea.Height*.94), MinWidth=680,MinHeight=420,Content=root,
            FontFamily=new FontFamily("Segoe UI"), FontSize=14, Background=Ink("#F3F8F7") };
        var bar=new DockPanel { Margin=new Thickness(12,11,16,11) };
        Button back=Control("\u2190"), forward=Control("\u2192"), go=Control("Go");
        back.ToolTip="Back"; forward.ToolTip="Forward";
        var address=new TextBox { Text=url, Margin=new Thickness(10,0,4,0), Padding=new Thickness(9,5,9,5), VerticalContentAlignment=VerticalAlignment.Center, BorderBrush=Ink("#C9DDDA") };
        bar.Children.Add(back);bar.Children.Add(forward);DockPanel.SetDock(go,Dock.Right);bar.Children.Add(go);bar.Children.Add(address);
        if(spell)bar.Visibility=Visibility.Collapsed;
        DockPanel.SetDock(bar,Dock.Top);root.Children.Add(bar);
        var panel=new DockPanel {Margin=new Thickness(16,12,16,12)};
        var use=Control(spell?"Review changes":photo?"Capture photo":"Use this page",true);
        var cancel=Control("Cancel");
        foreach(var b in new[]{use,cancel}){DockPanel.SetDock(b,Dock.Right);panel.Children.Add(b);}
        var instructions=new StackPanel {Margin=new Thickness(0,0,10,0),VerticalAlignment=VerticalAlignment.Center};
        var note=new TextBlock {Text="Opening private browser\u2026",FontWeight=FontWeights.SemiBold,Foreground=Ink("#123F42"),TextWrapping=TextWrapping.Wrap};
        instructions.Children.Add(note);
        instructions.Children.Add(new TextBlock {Text="Public pages only. Do not sign in or enter personal details.",Foreground=Ink("#466867"),FontSize=12,TextWrapping=TextWrapping.Wrap});
        panel.Children.Add(instructions); DockPanel.SetDock(panel,Dock.Bottom);root.Children.Add(panel);
        var view=new WebView2();
        root.Children.Add(view);
        var json=new JavaScriptSerializer {MaxJsonLength=12000000};
        var hosts=new Dictionary<string,Task<bool>>(StringComparer.OrdinalIgnoreCase);
        string folder=Path.Combine(Path.GetTempPath(),"Oyudent-Source-"+Guid.NewGuid().ToString("N"));
        CoreWebView2 core=null;
        Action refresh=()=>{
            if(closed)return;
            bool active=core!=null && !busy;
            back.IsEnabled=active && core.CanGoBack;
            forward.IsEnabled=active && core.CanGoForward;
            address.IsEnabled=go.IsEnabled=active;
            use.IsEnabled=active && ready && (spell?core.Source==SpellUrl:photo?Allowed(core.Source):CanImport(core.Source));
        };
        Action<string> visit=target=>{
            if(!Allowed(target)){note.Text="Use a public HTTPS link without credentials or a custom port.";return;}
            pending=new Uri(target).AbsoluteUri;
            core.Navigate(pending);
        };
        refresh();
        back.Click+=(s,e)=>{pending="back";core.GoBack();};
        forward.Click+=(s,e)=>{pending="forward";core.GoForward();};
        go.Click+=(s,e)=>visit(address.Text.Trim());
        address.KeyDown+=(s,e)=>{if(e.Key==Key.Enter){e.Handled=true;visit(address.Text.Trim());}};
        cancel.Click+=(s,e)=>win.Close();
        win.Closed+=(s,e)=>{closed=true;view.Dispose();};
        use.Click+=async(s,e)=>{
            if(closed || busy || !ready || !use.IsEnabled)return;
            var source=core.Source;
            if(!Allowed(source) || (!photo && !CanImport(source)))return;
            long before=revision;
            busy=true;refresh();note.Text=photo?"Capturing this view\u2026":"Reading this page\u2026";
            try {
                string data;
                if(spell){
                    if(source!=SpellUrl)throw new InvalidOperationException();
                    var value=await core.ExecuteScriptAsync("(()=>{"+Editor+"return field.innerText;})()");
                    string text=json.Deserialize<string>(value);
                    if(!ValidDraft(source,text) || !value.StartsWith("\""))throw new InvalidOperationException();
                    data=json.Serialize(new {text=text});
                }else if(photo) {
                    using(var image=new MemoryStream()){
                        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,image);
                        if(image.Length<8 || image.Length>8000000)throw new InvalidOperationException();
                        data=json.Serialize(new {url=source,screenshot="data:image/png;base64,"+Convert.ToBase64String(image.ToArray())});
                    }
                }else{
                    string raw=await core.ExecuteScriptAsync(Script);
                    if(raw==null || raw.Length>6500000)throw new InvalidOperationException();
                    var values=json.Deserialize<Dictionary<string,string>>(raw);
                    if(values==null || values["url"]!=source || String.IsNullOrWhiteSpace(values["html"]) ||
                        values["html"].Length>1000000 || values["title"].Length>300 || values["selection"].Length>5000)throw new InvalidOperationException();
                    data=json.Serialize(new {url=source,title=values["title"],html=values["html"],selection=values["selection"]});
                }
                if(closed)return;
                if(before!=revision || core.Source!=source || !ready)throw new InvalidOperationException();
                result=data;
                win.Close();
            }catch{if(!closed)note.Text=spell?"Check the editor and keep the text within 1,200 characters.":photo?"Try a smaller window or choose a different photo.":"Choose a public product page and try again.";}
            finally{busy=false;refresh();}
        };
        win.Loaded+=async(s,e)=>{
            try{
                var env=await CoreWebView2Environment.CreateAsync(null,folder,new CoreWebView2EnvironmentOptions {AllowSingleSignOnUsingOSPrimaryAccount=false,AreBrowserExtensionsEnabled=false});
                env.BrowserProcessExited+=(o,a)=>{try{if(Directory.Exists(folder))Directory.Delete(folder,true);}catch{}};
                if(closed)return;
                var options=env.CreateCoreWebView2ControllerOptions();
                options.ProfileName="Research";
                options.IsInPrivateModeEnabled=true;
                await view.EnsureCoreWebView2Async(env,options);
                if(closed)return;
                core=view.CoreWebView2;
                if(!core.Profile.IsInPrivateModeEnabled)throw new InvalidOperationException();
                var cfg=core.Settings;
                cfg.AreDevToolsEnabled=cfg.AreHostObjectsAllowed=cfg.IsWebMessageEnabled=false;
                cfg.IsPasswordAutosaveEnabled=cfg.IsGeneralAutofillEnabled=false;
                cfg.AreDefaultScriptDialogsEnabled=cfg.AreDefaultContextMenusEnabled=cfg.AreBrowserAcceleratorKeysEnabled=false;
                core.PermissionRequested+=(o,a)=>{a.State=CoreWebView2PermissionState.Deny;a.Handled=true;};
                core.DownloadStarting+=(o,a)=>{a.Cancel=true;a.Handled=true;};
                core.SaveAsUIShowing+=(o,a)=>a.Cancel=true;
                core.LaunchingExternalUriScheme+=(o,a)=>a.Cancel=true;
                core.BasicAuthenticationRequested+=(o,a)=>a.Cancel=true;
                core.ClientCertificateRequested+=(o,a)=>{a.Cancel=true;a.Handled=true;};
                core.ServerCertificateErrorDetected+=(o,a)=>a.Action=CoreWebView2ServerCertificateErrorAction.Cancel;
                core.ScreenCaptureStarting+=(o,a)=>a.Cancel=true;
                core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
                core.WebResourceRequested+=async(o,a)=>{
                    var deferral=a.GetDeferral();
                    try{
                        var uri=a.Request.Uri;
                        bool ok=false;
                        if(!closed && Allowed(uri)){
                            var host=new Uri(uri).Host;
                            Task<bool> check;
                            if(!hosts.TryGetValue(host,out check) && hosts.Count<512)hosts[host]=check=PublicHost(host);
                            ok=check!=null && await check;
                        }
                        if(!closed && !ok)a.Response=env.CreateWebResourceResponse(new MemoryStream(),403,"Blocked","Cache-Control: no-store");
                    }catch{if(!closed)core.Stop();}
                    finally{try{deferral.Complete();}catch{}}
                };
                core.FrameNavigationStarting+=(o,a)=>a.Cancel=!Allowed(a.Uri);
                core.NewWindowRequested+=(o,a)=>{a.Handled=true;if(!spell && !busy && a.IsUserInitiated && Allowed(a.Uri))visit(a.Uri);};
                core.NavigationStarting+=(o,a)=>{
                    bool direct=pending==a.Uri || pending=="back" || pending=="forward";
                    pending=null;
                    if((spell && a.Uri!=SpellUrl) || busy || !Allowed(a.Uri) || !(direct || a.IsUserInitiated || a.IsRedirected)){
                        a.Cancel=true;
                        if(!busy)note.Text="Choose a public HTTPS link or enter its address above.";
                        return;
                    }
                    navigation=a.NavigationId;revision++;ready=false;refresh();note.Text="Loading\u2026";
                };
                core.SourceChanged+=(o,a)=>{revision++;address.Text=core.Source;refresh();};
                core.HistoryChanged+=(o,a)=>refresh();
                core.NavigationCompleted+=async(o,a)=>{
                    if(closed || a.NavigationId!=navigation)return;
                    ready=a.IsSuccess && a.HttpStatusCode>=200 && a.HttpStatusCode<400 && Allowed(core.Source);
                    if(spell && ready){
                        ready=false;
                        note.Text="Opening Spellcheck.mn...";
                        try{
                            var script="(draft=>{"+Editor+Fill+"})("+json.Serialize(draft)+")";
                            for(int i=0;i<40 && !closed && navigation==a.NavigationId && core.Source==SpellUrl;i++){
                                var ok=await core.ExecuteScriptAsync(script);
                                if(closed || navigation!=a.NavigationId)return;
                                if(ok=="true"){ready=true;break;}
                                await Task.Delay(200);
                            }
                        }catch{}
                        if(closed || navigation!=a.NavigationId)return;
                        refresh();
                        note.Text=ready?"Check with Алдаа шалгах. Click flagged words, then review changes.":"Editor unavailable. Cancel and try the external link.";
                        return;
                    }
                    refresh();
                    note.Text=!ready?"This page could not load. Try a different link.":
                        photo?"Open the photo you want. Capture the visible area, then crop in Warehouse.":
                        !CanImport(core.Source)?"Open a supplier link to continue. Search results cannot be imported.":
                        mode=="catalog"?"Choose the supplier catalog with the products you want.":"Check the product and variant. Highlight any description you want to keep.";
                };
                refresh();visit(url);
            }catch{if(!closed){note.Text="The private browser could not open. Cancel and use a direct link.";use.IsEnabled=false;}}
        };
        // Let the warehouse WebView's message callback unwind before opening a modal window.
        await Task.Yield();
        if(owner!=null && !owner.IsVisible){view.Dispose();return null;}
        win.ShowDialog();
        return result;
    }
}
