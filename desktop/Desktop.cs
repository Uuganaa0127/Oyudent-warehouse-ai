using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using Path=System.IO.Path;

internal static class Program {
    internal const string Title="Oyudent Warehouse";
    internal static readonly string Home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Oyudent","WarehouseDesktop");
    internal static readonly string Package=Path.Combine(Home,"App-2.8.2");
    internal static string SDK;
    internal static Window Shell(){
        using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("Shell.xaml"))
            return (Window)XamlReader.Load(s);
    }
    static void Locate(){
        string here=AppDomain.CurrentDomain.BaseDirectory;
        string sdkFile=Path.Combine(here,"Microsoft.Web.WebView2.Wpf.dll");
        if(File.Exists(sdkFile)&&File.Exists(Path.Combine(here,"WebView2Loader.dll"))&&
           File.Exists(Path.Combine(here,"Microsoft.Web.WebView2.Core.dll"))&&
           AssemblyName.GetAssemblyName(sdkFile).Version.ToString()=="1.0.3967.48"){
            SDK=here;
            return;
        }
        var vs=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Microsoft Visual Studio");
        foreach(string release in new[]{"18","2022"})
        foreach(string edition in new[]{"Community","Professional","Enterprise","Preview"}){
            var folder=Path.Combine(vs,release,edition,"Common7","IDE","PrivateAssemblies");
            string name=Path.Combine(folder,"Microsoft.Web.WebView2.Wpf.dll");
            if(!File.Exists(name)||!File.Exists(Path.Combine(folder,"WebView2Loader.dll"))||!File.Exists(Path.Combine(folder,"Microsoft.Web.WebView2.Core.dll")))continue;
            if(AssemblyName.GetAssemblyName(name).Version.ToString()!="1.0.3967.48")continue;
            SDK=folder;
            break;
        }
        if(SDK!=null) AppDomain.CurrentDomain.AssemblyResolve+=(s,e)=>{
            string n=new AssemblyName(e.Name).Name;
            if(n!="Microsoft.Web.WebView2.Wpf"&&n!="Microsoft.Web.WebView2.Core")return null;
            return Assembly.LoadFrom(Path.Combine(SDK,n+".dll"));
        };
    }
    [STAThread] public static int Main(string[] args){
        bool test=args.Length==1&&args[0]=="--check";
        try{
            Locate();
            if(test){
                string dir=Path.Combine(Path.GetTempPath(),"Oyudent-"+Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(dir);Payload.Extract(dir);
                var w=Shell();
                new Interface(w);
                if(SDK!=null){
                    var core=Assembly.LoadFrom(Path.Combine(SDK,"Microsoft.Web.WebView2.Core.dll")).GetType("Microsoft.Web.WebView2.Core.CoreWebView2Environment");
                    core.GetMethod("SetLoaderDllFolderPath").Invoke(null,new object[]{SDK});
                    var ver=core.GetMethod("GetAvailableBrowserVersionString",new Type[]{typeof(string)}).Invoke(null,new object[]{null});
                    Console.WriteLine("WebView runtime "+ver);
                    var type=Assembly.LoadFrom(Path.Combine(SDK,"Microsoft.Web.WebView2.Wpf.dll")).GetType("Microsoft.Web.WebView2.Wpf.WebView2");
                    using(var v=(IDisposable)Activator.CreateInstance(type)){}
                }
                Console.WriteLine("Desktop shell, controls and bundled files OK");
                w.Close();
                return 0;
            }
            if(args.Length>0)return 2;
            bool primary;
            using(var m=new Mutex(true,@"Local\OyudentDesktop21",out primary)){
                if(!primary){MessageBox.Show("Warehouse Desktop is already open. Select its window on the taskbar.",Title);return 0;}
                var application=new Application();
                var window=Shell();
                var ui=new Interface(window);
                int result=application.Run(window);
                GC.KeepAlive(ui);
                return result;
            }
        }catch(Exception e){
            if(test)Console.Error.WriteLine(e.ToString());
            else MessageBox.Show(e.GetBaseException().Message,Title,MessageBoxButton.OK,MessageBoxImage.Warning);
            return 1;
        }
    }
}
internal sealed class Interface {
    const string URL="http://127.0.0.1:8787/";
    readonly Window w;
    readonly DesktopServer server=new DesktopServer();
    readonly DispatcherTimer clock=new DispatcherTimer();
    readonly Grid host;
    readonly ScrollViewer overview;
    IDisposable view;
    DesktopChecks state;
    bool pending,closing,testing,products,starting,dirty,importing,learning;
    string note="",embedError="";
    T C<T>(string id) where T:class{return (T)w.FindName(id);}
    Button B(string id){return C<Button>(id);}
    void Text(string id,string value){C<TextBlock>(id).Text=value;}
    static Brush ColorOf(string color){return (Brush)new BrushConverter().ConvertFromString(color);}
    void Notify(string s){
        Text("NoticeText",s);
        C<Border>("Notice").Visibility=String.IsNullOrWhiteSpace(s)?Visibility.Collapsed:Visibility.Visible;
    }
    void Dot(string text,string color){Text("TopStatus",text);C<Ellipse>("Led").Fill=ColorOf(color);}
    void Tabs(bool show){
        products=show;
        overview.Visibility=show?Visibility.Collapsed:Visibility.Visible;
        host.Visibility=show?Visibility.Visible:Visibility.Collapsed;
        foreach(string id in new[]{"ChecksTab","ProductsTab"}){
            bool on=(id=="ProductsTab")==show;
            B(id).Background=ColorOf(on?"#24545A":"#102E35");
            B(id).Foreground=ColorOf(on?"#FFFFFF":"#B8D5D4");
        }
    }
    void Enable(bool on){foreach(string id in new[]{"ProductsTab","ShowProducts","Files","Browser"})B(id).IsEnabled=on;}
    public Interface(Window window){
        w=window;host=C<Grid>("Host");overview=C<ScrollViewer>("Overview");
        w.Width=Math.Min(w.Width,SystemParameters.WorkArea.Width*.95);
        w.Height=Math.Min(w.Height,SystemParameters.WorkArea.Height*.94);
        Enable(false);Tabs(false);
        B("ProductsTab").Click+=async (o,e)=>await Products();
        B("ShowProducts").Click+=async (o,e)=>await Products();
        B("ChecksTab").Click+=async (o,e)=>{Tabs(false);await Refresh();};
        B("Refresh").Click+=async (o,e)=>{if(!server.Connected||state==null||!state.Online)await Start(false);else await Refresh();};
        B("Files").Click+=(o,e)=>{if(Directory.Exists(server.Folder))External(server.Folder);else Notify("The product directory cannot be opened.");};
        B("Browser").Click+=(o,e)=>External(URL);
        B("Test").Click+=async (o,e)=>await Test();
        B("Setup").Click+=(o,e)=>Setup(true);
        B("SmallModel").Click+=(o,e)=>Setup(false);
        clock.Interval=TimeSpan.FromSeconds(9);
        clock.Tick+=async (o,e)=>{if(!starting&&!closing&&(!products||state==null||!state.TranslatorReady))await Refresh();};
        w.Loaded+=async (o,e)=>await Start(true);
        w.Closing+=(o,e)=>{
            if(dirty&&MessageBox.Show(w,"This product has unsaved edits. Close and discard them?",Program.Title,MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes){e.Cancel=true;return;}
            string warning=ActivityWarning(learning,testing||importing,server.Owned);
            if(warning!=null&&MessageBox.Show(w,warning,Program.Title,MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes){e.Cancel=true;return;}
            closing=true;clock.Stop();
        };
        w.Closed+=(o,e)=>{try{if(view!=null)view.Dispose();}finally{server.Dispose();}};
    }
    static string ActivityWarning(bool learning,bool busy,bool owned){
        if(learning){
            if(!owned)return "Learning is in progress. Closing this window may interrupt it. Close anyway?";
            return busy?"Learning and another task are in progress. Close Warehouse and interrupt both?":"Learning is in progress. Close Warehouse and interrupt learning?";
        }
        return busy&&owned?"An import or translation is running. Close Warehouse and stop it?":null;
    }
    void External(string path){
        try{Process.Start(new ProcessStartInfo(path){UseShellExecute=true});}
        catch(Exception e){Notify("Windows could not open this item. "+e.Message);}
    }
    Process installer;
    void Setup(bool large){
        if(learning||testing||importing){ Notify("Finish the current task before changing translators.");return; }
        if(installer!=null&&!installer.HasExited){ Notify("An installer is already open. Finish setup in that window first.");return; }
        string choice=large?"Qwen3 8B (5.03 GB model, allow 7 GB of disk space)":"Qwen3 4B (allow 4 GB of disk space)";
        if(MessageBox.Show(w,"Set up "+choice+"?\n\nMissing files are downloaded and verified. Your current translator and saved products are preserved. Restart Warehouse after setup to use the selection.",Program.Title,MessageBoxButton.YesNo,MessageBoxImage.Question)!=MessageBoxResult.Yes)return;
        try{
            installer=Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"cmd.exe"),large?"/d /c Setup-Translator.cmd 8b":"/d /c Setup-Translator.cmd 4b"){WorkingDirectory=Program.Package,UseShellExecute=false});
        }catch(Exception e){Notify(e.Message);}
    }
    async Task Start(bool enter){
        if(starting||closing)return;
        starting=true;B("Refresh").IsEnabled=false;
        try{
            Notify("");Dot("Starting warehouse","#FFCA88");
            Text("ServerStatus","Checking program files and your existing warehouse. First startup may download Node.js.");
            await Task.Run(()=>Payload.Extract(Program.Package));
            if(closing)return;
            await server.EnsureAsync(Program.Package);
            if(closing)return;
            note=server.Legacy?"An earlier Warehouse service is running. Finish your work, close its original window and reopen this EXE for all version 2.8.2 features.":"";
            await Refresh();
            clock.Start();
            if(enter&&state!=null&&state.Online)await Products();
        }
        catch(Exception e){
            Tabs(false);Enable(false);
            Dot("Check startup","#F7B2A5");Text("ServerStatus","Could not start the local warehouse.");
            Notify(e.GetBaseException().Message);C<TextBox>("Log").Text=server.LogText;
        }
        finally{starting=false;B("Refresh").IsEnabled=true;}
    }
    async Task Refresh(){
        if(closing||pending||!server.Connected)return;
        pending=true;
        try{
            var s=await DesktopChecks.ReadAsync();
            if(closing)return;
            state=s;Enable(s.Online);if(s.Online&&view==null)importing=s.Importing;
            C<TextBox>("Log").Text=server.Status+Environment.NewLine+server.LogText+Environment.NewLine+embedError;
            B("Test").IsEnabled=s.Online&&s.TranslatorReady&&!testing;
            if(!s.Online){Dot("Warehouse offline","#FFBC8E");Text("ServerStatus","Click Refresh checks to reconnect.");Notify(s.Error);return;}
            Dot(s.TranslatorReady?"Translator ready":"Manual translation",s.TranslatorReady?"#69DFB6":"#FFCA88");
            Text("ServerStatus",(server.Owned?"Running in this window":"Connected to your existing warehouse")+"   ·   Checked "+DateTime.Now.ToString("HH:mm:ss"));
            Text("Products",s.Products.ToString());Text("Drafts",s.Drafts.ToString());Text("Approved",s.Approved.ToString());Text("Photos",s.Photos.ToString());
            Text("Model",s.Model);Text("Gpu",String.IsNullOrWhiteSpace(s.Gpu)?"Unavailable":s.Gpu);
            Text("Memory",String.IsNullOrWhiteSpace(s.Memory)?"No memory reading":s.Memory);
            Text("Ready",s.TranslatorReady?"Connected. Try a bilingual sample below.":"Loading or offline. You can edit drafts manually.");
            Text("PathLabel",s.Folder);Text("Training",s.Training+" training examples   ·   "+s.Evaluation+" evaluation examples");
            Text("Imports",s.BatchTotal>0?(s.Importing?"Importing products":"Last import")+"   ·   "+s.BatchDone+" of "+s.BatchTotal+" processed":"No active brand import");
            B("Setup").Visibility=B("SmallModel").Visibility=(server.Owned&&!server.Legacy)?Visibility.Visible:Visibility.Collapsed;
            Notify((note+" "+s.Error).Trim());
        }catch(Exception e){Notify(e.Message);}
        finally{pending=false;}
    }
    async Task Test(){
        if(testing||closing)return;
        testing=true;B("Test").IsEnabled=false;
        C<Border>("TestCard").Visibility=Visibility.Visible;
        var box=C<TextBox>("Result");box.Text="Translating a sample product on this PC…";
        try{box.Text=await DesktopChecks.TestTranslationAsync();}
        catch(Exception e){box.Text=e.GetBaseException().Message;}
        finally{testing=false;B("Test").IsEnabled=state!=null&&state.TranslatorReady;}
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    async Task Embed(){
        var content=new Embedded();
        view=content;
        await content.Start(host,Path.Combine(Program.Home,"WebView"),Program.SDK,message=>{
            if(!closing){Tabs(false);note=message;Notify(note);}
        },server.Legacy,value=>dirty=value,value=>importing=value,value=>learning=value);
    }
    async Task Products(){
        if(closing||state==null||!state.Online)return;
        if(view!=null){Tabs(true);return;}
        if(Program.SDK!=null&&embedError==""){
            try{Tabs(true);await Embed();return;}
            catch(Exception e){
                embedError=e.GetBaseException().Message;
                if(view!=null)view.Dispose();
                view=null;host.Children.Clear();
            }
        }
        Tabs(false);
        if(closing)return;
        try{
          foreach(string exe in new[]{Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),"Microsoft","Edge","Application","msedge.exe"),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Microsoft","Edge","Application","msedge.exe"),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Google","Chrome","Application","chrome.exe")}){
            if(!File.Exists(exe))continue;
            Process.Start(new ProcessStartInfo(exe,"--app="+URL){UseShellExecute=false});
            note=server.Legacy?"Your browser is connected to an earlier Warehouse service. Close the old service and reopen this EXE to use version 2.8.2.":"The product library opened in its own window. Keep System check open while you work.";
            Notify(note);return;
          }
          note=server.Legacy?"An earlier Warehouse service is running. Close it and reopen this EXE to use version 2.8.2.":"Keep this window open while using the product library in your browser.";Notify(note);External(URL);
        }catch(Exception e){Notify(e.GetBaseException().Message);}
    }
}
