using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Drawing = System.Drawing;

[assembly: System.Reflection.AssemblyTitle("VersePC2")]
[assembly: System.Reflection.AssemblyDescription("VersePC2 transparent startup animation")]
[assembly: System.Reflection.AssemblyProduct("VersePC2")]
[assembly: System.Reflection.AssemblyVersion("1.9.8.4")]
[assembly: System.Reflection.AssemblyFileVersion("1.9.8.4")]

internal static class Program {
    internal static string Root, Target, LogFile, Evidence;
    internal static bool Diagnostic;
    internal static Process Child;
    private static Mutex LaunchMutex;
    private static bool OwnsMutex;
    internal static IntPtr HiddenWindow;
    internal static long OriginalStyle;
    internal static byte OriginalAlpha = 255;
    internal static uint OriginalKey, OriginalFlags;
    internal static string OriginalRegion = "-";
    internal static bool RegionCaptured;
    internal static readonly Stopwatch Clock = Stopwatch.StartNew();
    internal static void Log(string text) { try { File.AppendAllText(LogFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " +" + Clock.ElapsedMilliseconds + "ms " + text + Environment.NewLine, Encoding.UTF8); } catch {} }
    internal static string Quote(string value) {
        if (value.Length > 0 && value.IndexOfAny(new [] {' ', '\t', '\n', '\v', '"'}) < 0) return value;
        var b = new StringBuilder("\""); int slashes = 0;
        foreach (char c in value) { if (c == '\\') { slashes++; continue; } if (c == '"') { b.Append('\\', slashes * 2 + 1).Append(c); slashes = 0; continue; } b.Append('\\', slashes).Append(c); slashes = 0; }
        return b.Append('\\', slashes * 2).Append('"').ToString();
    }
    [STAThread] private static int Main(string[] args) {
        if (args.Length == 9 && args[0] == "--versepc2-splash-watchdog") return Watchdog(args);
        Root = AppDomain.CurrentDomain.BaseDirectory;
        Target = System.IO.Path.Combine(Root, "VersePC2.app.exe");
        var forwarded = args;
        if (args.Length >= 3 && args[0] == "--versepc2-splash-test") {
            Diagnostic = true; Target = System.IO.Path.GetFullPath(args[1]); Evidence = System.IO.Path.GetFullPath(args[2]);
            Directory.CreateDirectory(Evidence); forwarded = args.Skip(3).ToArray();
        }
        string appDir = System.IO.Path.GetDirectoryName(Target);
        string support = Diagnostic ? Evidence : System.IO.Path.Combine(Root, ".versepc2-splash");
        Directory.CreateDirectory(support); LogFile = System.IO.Path.Combine(support, "startup.log");
        try {
            if (File.Exists(LogFile) && new FileInfo(LogFile).Length > 524288) File.Move(LogFile, LogFile + "." + DateTime.Now.ToString("yyyyMMddHHmmss"));
            if (!File.Exists(Target)) throw new FileNotFoundException("未找到主程序 VersePC2.app.exe。请恢复备份或重新安装启动动画。", Target);
            Log("launcher start; diagnostic=" + Diagnostic + "; arguments=" + forwarded.Length);
            if (forwarded.Length == 0) {
                LaunchMutex=new Mutex(false,@"Local\VersePC2.Splash."+Target.ToUpperInvariant().GetHashCode().ToString("X8"));
                try { OwnsMutex=LaunchMutex.WaitOne(0,false); } catch(AbandonedMutexException) { OwnsMutex=true; }
                if(!OwnsMutex) { Log("another startup animation is active"); return 0; }
                foreach (var p in Process.GetProcessesByName(System.IO.Path.GetFileNameWithoutExtension(Target))) {
                    try { if (p.Id != Process.GetCurrentProcess().Id && String.Equals(p.MainModule.FileName, Target, StringComparison.OrdinalIgnoreCase)) { IntPtr h=FindMainWindow(p); if(h!=IntPtr.Zero) { Native.ShowWindow(h, Native.IsIconic(h) ? 9 : 5); if(!Native.IsWindowVisible(h)) Native.ShowWindow(h,5); Native.SetForegroundWindow(h); } Log("activated existing main process; hwnd="+h.ToInt64()+"; visible="+(h!=IntPtr.Zero && Native.IsWindowVisible(h))); return 0; } } catch {} finally { p.Dispose(); }
                }
            }
            // Forward command-line/protocol/helper invocations directly to preserve the original program's behavior.
            if (forwarded.Length > 0) { Child = StartChild(forwarded); Log("forwarded invocation without splash"); return 0; }
            AppDomain.CurrentDomain.ProcessExit += delegate { Restore(false); };
            var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
            app.DispatcherUnhandledException += delegate(object sender, DispatcherUnhandledExceptionEventArgs e) { Log("UI error: " + e.Exception); Restore(true); e.Handled=true; app.Shutdown(1); };
            var window = new SplashWindow(appDir);
            app.Run(window);
            return 0;
        } catch(Exception e) {
            Log("fatal: " + e); Restore(true);
            if (Child == null && File.Exists(Target)) { try { StartChild(forwarded); return 0; } catch {} }
            if (Child == null) MessageBox.Show(e.Message, "VersePC2", MessageBoxButton.OK, MessageBoxImage.Error);
            return 1;
        } finally { Restore(false); if(OwnsMutex) LaunchMutex.ReleaseMutex(); if(LaunchMutex!=null) LaunchMutex.Dispose(); }
    }
    internal static Process StartChild(string[] args) {
        var info = new ProcessStartInfo(Target, String.Join(" ", args.Select(Quote).ToArray())) { WorkingDirectory = System.IO.Path.GetDirectoryName(Target), UseShellExecute = false };
        return Process.Start(info);
    }
    private static IntPtr FindMainWindow(Process process) {
        // Process.MainWindowHandle can select Tao's 16px event window when the real window is hidden.
        IntPtr found=IntPtr.Zero;
        Native.EnumWindows(delegate(IntPtr window,IntPtr param) {
            uint pid; Native.GetWindowThreadProcessId(window,out pid);
            if(pid==(uint)process.Id && Native.GetAncestor(window,2)==window) {
                var title=new StringBuilder(512); Native.GetWindowText(window,title,title.Capacity);
                Native.RECT rect;
                if(title.ToString().IndexOf("VersePC",StringComparison.OrdinalIgnoreCase)>=0 && Native.GetWindowRect(window,out rect) && rect.Right-rect.Left>=400 && rect.Bottom-rect.Top>=200) { found=window; return false; }
            }
            return true;
        },IntPtr.Zero);
        return found;
    }
    internal static void Restore(bool activate) {
        IntPtr h = HiddenWindow;
        if(h==IntPtr.Zero || !Native.IsWindow(h)) return;
        if(RegionCaptured) RestoreRegion(h,OriginalRegion);
        Native.SetLayeredWindowAttributes(h, OriginalKey, OriginalAlpha, OriginalFlags == 0 ? 2U : OriginalFlags);
        if ((OriginalStyle & 0x80000L) == 0) Native.SetWindowLongPtr(h, -20, new IntPtr(OriginalStyle));
        Native.RedrawWindow(h, IntPtr.Zero, IntPtr.Zero, 0x185);
        if(activate) { if(!Native.IsWindowVisible(h)) Native.ShowWindow(h,5); Native.SetForegroundWindow(h); }
    }
    internal static string CaptureRegion(IntPtr window) {
        IntPtr region=Native.CreateRectRgn(0,0,0,0);
        try {
            if(Native.GetWindowRgn(window,region)==0) return "-";
            uint length=Native.GetRegionData(region,0,null);
            if(length==0 || length>65536) throw new InvalidOperationException("Unexpected original window region size");
            var bytes=new byte[length];
            if(Native.GetRegionData(region,length,bytes)==0) throw new InvalidOperationException("Cannot preserve original window region");
            return Convert.ToBase64String(bytes);
        } finally { Native.DeleteObject(region); }
    }
    internal static void RestoreRegion(IntPtr window,string encoded) {
        IntPtr region=IntPtr.Zero;
        if(encoded!="-") { var bytes=Convert.FromBase64String(encoded); region=Native.ExtCreateRegion(IntPtr.Zero,(uint)bytes.Length,bytes); if(region==IntPtr.Zero) throw new InvalidOperationException("Cannot restore original window region"); }
        if(Native.SetWindowRgn(window,region,true)==0 && region!=IntPtr.Zero) Native.DeleteObject(region);
    }
    internal static void EmptyRegion(IntPtr window) {
        IntPtr region=Native.CreateRectRgn(0,0,0,0);
        if(region==IntPtr.Zero || Native.SetWindowRgn(window,region,true)==0) { if(region!=IntPtr.Zero) Native.DeleteObject(region); throw new InvalidOperationException("Cannot hide the main window region"); }
    }
    internal static int Watchdog(string[] args) {
        try {
            int parent = Int32.Parse(args[1], CultureInfo.InvariantCulture);
            uint child = UInt32.Parse(args[2], CultureInfo.InvariantCulture);
            IntPtr hwnd = new IntPtr(Int64.Parse(args[3], CultureInfo.InvariantCulture));
            long style = Int64.Parse(args[4], CultureInfo.InvariantCulture);
            byte alpha = Byte.Parse(args[5], CultureInfo.InvariantCulture);
            uint key = UInt32.Parse(args[6], CultureInfo.InvariantCulture), flags = UInt32.Parse(args[7], CultureInfo.InvariantCulture);
            string region=args[8];
            try { using(var p=Process.GetProcessById(parent)) p.WaitForExit(45000); } catch(ArgumentException) {}
            uint owner; Native.GetWindowThreadProcessId(hwnd,out owner);
            if(Native.IsWindow(hwnd) && owner==child) {
                RestoreRegion(hwnd,region);
                Native.SetLayeredWindowAttributes(hwnd, key, alpha, flags == 0 ? 2U : flags);
                if((style & 0x80000L)==0) Native.SetWindowLongPtr(hwnd,-20,new IntPtr(style));
                Native.RedrawWindow(hwnd,IntPtr.Zero,IntPtr.Zero,0x185);
            }
        } catch {} return 0;
    }
}

internal sealed class SplashWindow : Window {
    private double logoSize=120;
    private readonly Canvas root = new Canvas();
    private readonly Grid revealScene = new Grid { ClipToBounds=true };
    private readonly Canvas revealContents = new Canvas();
    private readonly Grid cubeReveal = new Grid();
    private readonly Grid cubeEffects = new Grid();
    private readonly Canvas cubeViewport = new Canvas { ClipToBounds=true };
    private readonly Grid cubeLayer = new Grid { Width=120, Height=120, RenderTransformOrigin=new Point(.5,.5) };
    private readonly Canvas cube = new Canvas { Width=512, Height=512 };
    private readonly ScaleTransform cubeScale = new ScaleTransform(1,1);
    private readonly BlurEffect cubeBlur = new BlurEffect { Radius=0, RenderingBias=RenderingBias.Performance };
    private readonly TranslateTransform[] faceOffsets={new TranslateTransform(),new TranslateTransform(),new TranslateTransform()};
    private readonly Vector[] faceStarts={new Vector(0,-360),new Vector(-340,230),new Vector(340,230)};
    private readonly Canvas letter = new Canvas { Width=512, Height=512 };
    private readonly System.Windows.Shapes.Path ink = new System.Windows.Shapes.Path { Stroke=Brushes.White, StrokeThickness=26, StrokeStartLineCap=PenLineCap.Round, StrokeEndLineCap=PenLineCap.Round, StrokeLineJoin=PenLineJoin.Round };
    private readonly BlurEffect pageBlur = new BlurEffect { Radius=20, RenderingBias=RenderingBias.Performance };
    private readonly Image page = new Image { Visibility=Visibility.Hidden, Stretch=Stretch.Fill };
    private readonly Grid vLayer = new Grid { Width=120, Height=120 };
    private CustomStartupAnimation customAnimation;
    private readonly Stopwatch time = new Stopwatch();
    private readonly string timingLog;
    private long logOffset;
    private IntPtr hook, hwnd;
    private readonly Native.WinEventDelegate eventHandler;
    private double transitionAt=-1, readyAt=-1;
    private bool started, hidden, restored, haveImage, snappedLoading, snappedExpand, snappedClear;
    private int frame;
    private int transitionFrames;
    private double previousFrame, largestFrameGap;
    private string tail="";
    private Native.RECT mainRect;
    private BitmapSource snapshot;
    private bool reducedMotion;
    private double finalRadius;
    private bool written;
    private bool liveReveal;
    private bool transitionStarting, savingEvidence;
    private bool transitionPrepared;
    private int preparedFrames;
    private TimeSpan previousRenderingStamp=TimeSpan.MinValue;
    private double sceneLeft, sceneTop, sceneWidth, sceneHeight;
    private double anchorX, anchorY, centerX, centerY;
    private bool anchorLocked;
    private Point anchorScreen;
    private double maximumAnchorDrift;
    private double maximumFlightEndpointError, maximumTransitionScaleJump;
    private readonly HashSet<string> evidenceStages = new HashSet<string>();
    private double DurationScale { get { return reducedMotion ? .18 : 1.0; } }
    private double WriteDuration { get { return customAnimation!=null ? customAnimation.Duration*(reducedMotion?.18:1) : reducedMotion ? 100 : 360; } }
    private double InitialRadius { get { return customAnimation!=null ? customAnimation.Size/2 : logoSize/2; } }
    private bool HexagonReveal { get { return customAnimation==null || customAnimation.Hexagon; } }
    internal SplashWindow(string appDir) {
        Title="VersePC2 · 启动中"; WindowStyle=WindowStyle.None; ResizeMode=ResizeMode.NoResize;
        AllowsTransparency=true; Background=Brushes.Transparent; ShowInTaskbar=false; ShowActivated=false; Topmost=true;
        // Keep this transparent overlay stationary. Only the page layer follows the real main window's bounds.
        var work=SystemParameters.WorkArea; Left=work.Left; Top=work.Top; Width=work.Width; Height=work.Height;
        reducedMotion=!SystemParameters.ClientAreaAnimation;
        string dataDir=System.IO.Path.Combine(appDir,"data");
        try { var serializer=new JavaScriptSerializer(); string conf=System.IO.Path.Combine(appDir,"data-config.json"); if(File.Exists(conf)) { var data=serializer.Deserialize<Dictionary<string,object>>(File.ReadAllText(conf)); object value; if(data.TryGetValue("dataDir",out value) && value is string) dataDir=System.IO.Path.GetFullPath(System.IO.Path.Combine(appDir,(string)value)); } } catch(Exception e) { Program.Log("data path fallback: "+e.Message); }
        timingLog=System.IO.Path.Combine(dataDir,"logs","startup-timing.log");
        Content=root; root.ClipToBounds=true;
        root.Children.Add(revealScene); root.Children.Add(cubeReveal); root.Children.Add(vLayer);
        revealScene.Children.Add(revealContents); revealContents.Children.Add(page);
        cubeReveal.Children.Add(cubeEffects); cubeEffects.Children.Add(cubeViewport); cubeViewport.Children.Add(cubeLayer);
        cubeEffects.Effect=cubeBlur; cubeLayer.RenderTransform=cubeScale;
        cubeLayer.Children.Add(new Viewbox { Stretch=Stretch.Uniform, Child=cube });
        AddFace(0,"M256,26 L467,143 256,259 45,143 Z","#9070FF");
        AddFace(1,"M45,143 L256,259 256,486 45,370 Z","#4A2ECC");
        AddFace(2,"M467,143 L467,370 256,486 256,259 Z","#5A3EDC");
        UpdateAssembly(0);
        letter.Children.Add(ink); UpdateWriting(0);
        vLayer.Children.Add(new Viewbox { Stretch=Stretch.Uniform, Child=letter });
        customAnimation=CustomStartupAnimation.Load(dataDir,out logoSize);
        cubeLayer.Width=cubeLayer.Height=logoSize;
        vLayer.Width=vLayer.Height=logoSize;
        if(customAnimation!=null) {
            cubeReveal.Visibility=Visibility.Hidden;vLayer.Children.Clear();vLayer.Width=vLayer.Height=customAnimation.Size;
            vLayer.Children.Add(customAnimation.Visual);
        }
        SizeChanged += delegate { LayoutLayers(); };
        SourceInitialized += delegate { var handle=new WindowInteropHelper(this).Handle; long style=Native.GetWindowLongPtr(handle,-20).ToInt64(); Native.SetWindowLongPtr(handle,-20,new IntPtr(style|0x20L|0x80L|0x08000000L)); };
        ContentRendered += delegate { if(!started) { started=true; Dispatcher.BeginInvoke(DispatcherPriority.Background,new Action(Begin)); } };
        Closed += delegate { CompositionTarget.Rendering-=Render; if(hook!=IntPtr.Zero) Native.UnhookWinEvent(hook); Program.Restore(false); page.Source=null; snapshot=null; Program.Log("splash closed"); };
        eventHandler=WindowEvent;
    }
    private void AddFace(int index,string geometry,string color) {
        Brush brush=(Brush)new BrushConverter().ConvertFromString(color); brush.Freeze();
        cube.Children.Add(new System.Windows.Shapes.Path { Data=Geometry.Parse(geometry),Fill=brush,Stroke=brush,StrokeThickness=.6,StrokeLineJoin=PenLineJoin.Miter,RenderTransform=faceOffsets[index] });
    }
    private void UpdateAssembly(double progress) {
        double remaining=1-Smooth(Clamp(progress));
        for(int i=0;i<faceOffsets.Length;i++) { faceOffsets[i].X=faceStarts[i].X*remaining;faceOffsets[i].Y=faceStarts[i].Y*remaining; }
        cubeEffects.Opacity=Smooth(Clamp(progress/.22));
    }
    private void UpdateWriting(double progress) {
        var geometry=new StreamGeometry();
        using(var pen=geometry.Open()) {
            pen.BeginFigure(new Point(212,208),false,false);
            if(progress<=.5) pen.LineTo(new Point(212+88*progress,208+196*progress),true,false);
            else { pen.LineTo(new Point(256,306),true,false); pen.LineTo(new Point(256+88*(progress-.5),306-196*(progress-.5)),true,false); }
        }
        geometry.Freeze(); ink.Data=geometry; ink.Visibility=progress<=0 ? Visibility.Hidden : Visibility.Visible;
    }
    private void LayoutLayers() {
        double w=ActualWidth>0?ActualWidth:Width,h=ActualHeight>0?ActualHeight:Height;
        root.Width=w; root.Height=h;
        if(!anchorLocked) { anchorX=w/2; anchorY=h/2; }
        double pw=sceneWidth>0 ? sceneWidth : w,ph=sceneHeight>0 ? sceneHeight : h;
        page.Width=pw; page.Height=ph;
        revealScene.Width=pw; revealScene.Height=ph; revealContents.Width=pw; revealContents.Height=ph;
        cubeReveal.Width=w; cubeReveal.Height=h; cubeEffects.Width=w;cubeEffects.Height=h;cubeViewport.Width=w;cubeViewport.Height=h;
        Canvas.SetLeft(cubeLayer,anchorX-logoSize/2);Canvas.SetTop(cubeLayer,anchorY-logoSize/2);
        Canvas.SetLeft(revealScene,sceneLeft); Canvas.SetTop(revealScene,sceneTop);
        centerX=anchorX-sceneLeft; centerY=anchorY-sceneTop;
        Canvas.SetLeft(vLayer,anchorX-vLayer.Width/2); Canvas.SetTop(vLayer,anchorY-vLayer.Height/2);
    }
    private void Begin() {
        LayoutLayers(); UpdateLayout(); anchorScreen=PointToScreen(new Point(anchorX,anchorY)); anchorLocked=true;
        time.Start(); Program.Log("WPF rendering tier="+(RenderCapability.Tier >> 16)+"; animation="+(customAnimation==null?"default-three-rhombi-handwritten-V":"custom-"+customAnimation.Kind)+"; intro="+WriteDuration+"ms; transition=620ms; fixed screen anchor="+anchorScreen);
        try { if(File.Exists(timingLog)) logOffset=new FileInfo(timingLog).Length; } catch {}
        try { Program.Child=Program.StartChild(new string[0]); Program.Log("main process started pid="+Program.Child.Id+"; log offset="+logOffset); }
        catch(Exception e) { Program.Log("main start failed: "+e); Close(); MessageBox.Show("主程序启动失败："+e.Message,"VersePC2"); return; }
        hook=Native.SetWinEventHook(0x8000,0x8002,IntPtr.Zero,eventHandler,(uint)Program.Child.Id,0,0);
        CompositionTarget.Rendering+=Render;
    }
    private void WindowEvent(IntPtr hookHandle,uint type,IntPtr window,int objectId,int childId,uint thread,uint stamp) {
        if(objectId==0 && childId==0 && !hidden) TryHide(window);
    }
    private void FindWindow() {
        Native.EnumWindows(delegate(IntPtr window,IntPtr value) { uint pid; Native.GetWindowThreadProcessId(window,out pid); if(pid==(uint)Program.Child.Id) TryHide(window); return !hidden; },IntPtr.Zero);
    }
    private void TryHide(IntPtr window) {
        if(hidden || window==IntPtr.Zero || Native.GetAncestor(window,2)!=window) return;
        uint pid; Native.GetWindowThreadProcessId(window,out pid); if(pid!=(uint)Program.Child.Id) return;
        var title=new StringBuilder(512); Native.GetWindowText(window,title,title.Capacity);
        if(title.ToString().IndexOf("VersePC",StringComparison.OrdinalIgnoreCase)<0) return;
        Native.RECT r; if(!Native.GetWindowRect(window,out r) || r.Right-r.Left<400 || r.Bottom-r.Top<200) return;
        hwnd=window; mainRect=r;
        Program.HiddenWindow=window; Program.OriginalStyle=Native.GetWindowLongPtr(window,-20).ToInt64();
        Program.OriginalRegion=Program.CaptureRegion(window); Program.RegionCaptured=true;
        if((Program.OriginalStyle&0x80000L)!=0) Native.GetLayeredWindowAttributes(window,out Program.OriginalKey,out Program.OriginalAlpha,out Program.OriginalFlags);
        Native.SetWindowLongPtr(window,-20,new IntPtr(Program.OriginalStyle|0x80000L));
        if(!Native.SetLayeredWindowAttributes(window,0,0,2)) { Program.Log("could not hide main window; continuing without blocking"); Program.Restore(false); Close(); return; }
        hidden=true;
        try {
            var info=new ProcessStartInfo(System.Reflection.Assembly.GetExecutingAssembly().Location,
                "--versepc2-splash-watchdog "+Process.GetCurrentProcess().Id+" "+Program.Child.Id+" "+window.ToInt64()+" "+Program.OriginalStyle+" "+Program.OriginalAlpha+" "+Program.OriginalKey+" "+Program.OriginalFlags+" "+Program.OriginalRegion) { UseShellExecute=false, CreateNoWindow=true, WorkingDirectory=Program.Root };
            Process.Start(info).Dispose();
        } catch(Exception e) { Program.Log("watchdog unavailable: "+e.Message); Program.Restore(false); Close(); return; }
        Program.EmptyRegion(window);
        PositionOverMain(); Program.Log("main window hidden with empty region; hwnd="+window.ToInt64()+"; rect="+(r.Right-r.Left)+"x"+(r.Bottom-r.Top));
    }
    private void PositionOverMain() {
        if(hwnd==IntPtr.Zero || !Native.GetWindowRect(hwnd,out mainRect)) return;
        Native.RECT client; Native.POINT origin=new Native.POINT();
        if(Native.GetClientRect(hwnd,out client) && Native.ClientToScreen(hwnd,ref origin)) { mainRect.Left=origin.X; mainRect.Top=origin.Y; mainRect.Right=origin.X+client.Right; mainRect.Bottom=origin.Y+client.Bottom; }
        Point start=PointFromScreen(new Point(mainRect.Left,mainRect.Top));
        Point end=PointFromScreen(new Point(mainRect.Right,mainRect.Bottom));
        sceneLeft=start.X; sceneTop=start.Y; sceneWidth=end.X-start.X; sceneHeight=end.Y-start.Y;
        LayoutLayers(); UpdateLayout();
        Program.Log("page bounds updated without moving V; page="+sceneWidth+"x"+sceneHeight+"; page origin="+sceneLeft+","+sceneTop);
    }
    private bool ReadReady() {
        try {
            using(var stream=new FileStream(timingLog,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)) {
                if(stream.Length<logOffset) { logOffset=0; tail=""; }
                if(stream.Length>logOffset) {
                    stream.Position=logOffset;
                    using(var reader=new StreamReader(stream,Encoding.UTF8,true,4096,true)) tail+=reader.ReadToEnd();
                    logOffset=stream.Position;
                    if(tail.Length>65536) tail=tail.Substring(tail.Length-65536);
                }
            }
            return tail.Contains("mark done @") || tail.Contains("init total=");
        } catch { return false; }
    }
    private void Render(object sender,EventArgs args) {
        if(transitionStarting || savingEvidence) return;
        var rendering=args as RenderingEventArgs;
        if(rendering!=null) { if(rendering.RenderingTime==previousRenderingStamp) return; previousRenderingStamp=rendering.RenderingTime; }
        try {
            double ms=time.Elapsed.TotalMilliseconds;
            Point currentAnchor=PointToScreen(new Point(Canvas.GetLeft(vLayer)+vLayer.Width/2,Canvas.GetTop(vLayer)+vLayer.Height/2));
            maximumAnchorDrift=Math.Max(maximumAnchorDrift,(currentAnchor-anchorScreen).Length);
            if(Program.Child.HasExited) { Program.Log("main exited before handoff; code="+Program.Child.ExitCode); Close(); return; }
            if(!hidden && (++frame%2)==0) FindWindow();
            if(!written) {
                double writing=Clamp(ms/WriteDuration);
                if(customAnimation!=null)customAnimation.Update(writing*customAnimation.Duration);
                else {UpdateAssembly(writing);UpdateWriting(writing);}
                if(Program.Diagnostic) {
                    foreach(double threshold in new [] {.05,.18,.55,.88,.999}) {
                        string key="assembly-"+((int)(threshold*100)).ToString(CultureInfo.InvariantCulture);
                        if(writing>=threshold && evidenceStages.Add(key)) { SaveFrame(key+".png");Program.Log("assembly evidence progress="+writing.ToString("F3",CultureInfo.InvariantCulture)+"; ink/flight share same progress; face residual="+faceOffsets.Max(f=>Math.Sqrt(f.X*f.X+f.Y*f.Y)).ToString("F3",CultureInfo.InvariantCulture));break; }
                    }
                }
                if(Program.Diagnostic && writing>0 && writing<1) {
                    string mark=writing<.5 ? "pen-left" : "pen-right";
                    if(evidenceStages.Add(mark)) { SaveFrame(mark+".png"); Program.Log("pen evidence progress="+writing.ToString("F3",CultureInfo.InvariantCulture)); }
                }
                if(writing>=1) {
                    written=true;maximumFlightEndpointError=customAnimation!=null?0:faceOffsets.Max(f=>Math.Sqrt(f.X*f.X+f.Y*f.Y));
                    Program.Log("intro complete; choice="+(customAnimation==null?"default":customAnimation.Kind)+"; face endpoint residual="+maximumFlightEndpointError+"; fixed logo="+vLayer.ActualWidth+"x"+vLayer.ActualHeight);
                    if(Program.Diagnostic)SaveFrame("assembly-complete.png");
                }
            }
            if(hidden && !restored && !liveReveal) MaintainMainHidden();
            if(Program.Diagnostic && hidden && written && !snappedLoading && readyAt<0 && ms>800) { snappedLoading=true; SaveFrame("01-loading-transparent.png"); }
            if(transitionAt<0) {
                if(hidden && readyAt<0 && ReadReady()) { readyAt=ms; Program.Log("readiness signal received from current startup log"); }
                if(transitionPrepared) {
                    // Give the prepared page its first composed frame before starting the reveal clock.
                    if(++preparedFrames>=2) { transitionAt=time.Elapsed.TotalMilliseconds; Program.Log("shared-logo transition started after prepared frame; cube scale=1; V screen anchor="+currentAnchor); }
                } else if(written && readyAt>=0 && (!Program.Diagnostic || ms>=2600)) StartTransition();
                if(ms>30000) { Program.Log("readiness timeout; restoring application without waiting longer"); Program.Restore(true); Close(); }
                return;
            }
            double t=(ms-transitionAt)/DurationScale, w=sceneWidth,h=sceneHeight;
            if(previousFrame>0) largestFrameGap=Math.Max(largestFrameGap,ms-previousFrame);
            previousFrame=ms; transitionFrames++;
            double p=Smooth(Clamp(t/374));
            double radius=InitialRadius+(finalRadius-InitialRadius)*p;
            cubeScale.ScaleX=cubeScale.ScaleY=radius/(logoSize/2);
            cubeBlur.Radius=24*Smooth(Clamp(t/300));
            cubeEffects.Opacity=1-Smooth(Clamp(t/374));
            cubeReveal.Clip=WindowBoundedLogoClip(radius);
            if(t>=393) cubeReveal.Visibility=Visibility.Hidden;
            page.Opacity=restored && haveImage ? 1-Smooth(Clamp((t-450)/100)) : Smooth(Clamp(t/110));
            pageBlur.Radius=20*(1-Smooth(Clamp(t/393)));
            revealScene.Clip=RevealClip(centerX,centerY,radius);
            if(liveReveal && !restored) SetLiveRevealRegion(radius);
            vLayer.Opacity=1-Smooth(Clamp((t-432)/180));
            if(Program.Diagnostic) SaveExpansionEvidence(t);
            if(Program.Diagnostic && !snappedExpand && t>=180) { snappedExpand=true; SaveFrame("02-expanding.png"); }
            if(t>=410 && !restored && CoversWindow(revealScene.Clip,w,h)) {
                page.Effect=null; page.Opacity=1;
                if(Program.Diagnostic && !snappedClear) { snappedClear=true; SaveFrame("03-clear-with-v.png"); }
                // Keep the fully opaque snapshot covering the live window while it is restored and repainted.
                Program.Restore(false); Native.DwmFlush(); restored=true;
                uint foregroundPid; Native.GetWindowThreadProcessId(Native.GetForegroundWindow(),out foregroundPid);
                if(foregroundPid==(uint)Program.Child.Id || foregroundPid==(uint)Process.GetCurrentProcess().Id) Native.SetForegroundWindow(hwnd);
                Program.Log("live main window restored under opaque snapshot after shared logo outline covers window; overlap crossfade=450..550ms; V size unchanged");
            }
            if(restored && haveImage) {
                page.Opacity=1-Smooth(Clamp((t-450)/100));
                if(t>=550) page.Visibility=Visibility.Hidden;
            }
            if(t>=620) {
                if(!restored) throw new InvalidOperationException("Reveal mask did not cover the complete main window");
                if(Program.Diagnostic) {
                    var final=CaptureWindow(hwnd); if(final!=null) SaveBitmap(final,"04-live-main.png");
                    File.WriteAllText(System.IO.Path.Combine(Program.Evidence,"result.json"),new JavaScriptSerializer().Serialize(new { success=true, target=Program.Target, processId=Program.Child.Id, readiness="current-startup-log", screenshotAvailable=haveImage, reducedMotion=reducedMotion, mainWindow=hwnd.ToInt64(), width=mainRect.Right-mainRect.Left,height=mainRect.Bottom-mainRect.Top, mainRestored=restored, totalMilliseconds=(int)ms, animation=customAnimation==null?"default":"custom-"+customAnimation.Kind, introMilliseconds=WriteDuration, transitionMilliseconds=620, logoWidth=vLayer.ActualWidth, logoHeight=vLayer.ActualHeight, logoTransformIdentity=vLayer.RenderTransform.Value.IsIdentity, maximumAnchorDriftPixels=maximumAnchorDrift, flightEndpointError=maximumFlightEndpointError, transitionScaleDiscontinuity=maximumTransitionScaleJump, fixedAnchorX=anchorScreen.X,fixedAnchorY=anchorScreen.Y,preparedFrameCount=preparedFrames,handoffOverlapMilliseconds=100 }),Encoding.UTF8);
                }
                Program.Log("handoff complete; anchor drift="+maximumAnchorDrift.ToString("F3",CultureInfo.InvariantCulture)+"px; animation resources released; frames="+transitionFrames+"; largest frame gap="+(int)largestFrameGap+"ms"); Close();
            }
        } catch(Exception e) { Program.Log("animation fail-open: "+e); Program.Restore(true); Close(); }
    }
    private void StartTransition() {
        if(transitionStarting || transitionPrepared || transitionAt>=0) return;
        transitionStarting=true;
        try {
        PositionOverMain();
        maximumTransitionScaleJump=Math.Max(Math.Abs(cubeScale.ScaleX-1),Math.Abs(cubeScale.ScaleY-1));
        if(maximumFlightEndpointError>0.001 || maximumTransitionScaleJump>0.001) throw new InvalidOperationException("Assembly and expansion endpoints do not match");
        finalRadius=HexagonReveal?LogoCoverRadius(sceneWidth,sceneHeight,centerX,centerY):new [] {new Point(0,0),new Point(sceneWidth,0),new Point(sceneWidth,sceneHeight),new Point(0,sceneHeight)}.Max(point=>(point-new Point(centerX,centerY)).Length)+2;
        revealScene.Clip=RevealClip(centerX,centerY,InitialRadius);
        cubeReveal.Clip=WindowBoundedLogoClip(InitialRadius);
        if(Program.Diagnostic) File.WriteAllText(System.IO.Path.Combine(Program.Evidence,"window-bounds.json"),new JavaScriptSerializer().Serialize(new { left=sceneLeft,top=sceneTop,width=sceneWidth,height=sceneHeight,overlayWidth=ActualWidth,overlayHeight=ActualHeight,clippedAfterBlur=true }),Encoding.UTF8);
        if(Program.Diagnostic)SaveFrame("before-expansion.png");
        // Capture while the real window is alpha-zero; restore its empty region before presenting any frame.
        try { Native.SetLayeredWindowAttributes(hwnd,0,0,2); Program.RestoreRegion(hwnd,Program.OriginalRegion); snapshot=CaptureWindow(hwnd); }
        finally { Program.EmptyRegion(hwnd); Native.SetLayeredWindowAttributes(hwnd,0,0,2); }
        haveImage=snapshot!=null;
        if(!haveImage) { liveReveal=true; SetLiveRevealRegion(InitialRadius); Program.Log("capture unavailable; using native shared-logo outline reveal, never a full-page jump"); }
        else { page.Source=snapshot; page.Effect=pageBlur; page.Opacity=0; page.Visibility=Visibility.Visible; Program.Log("main frame captured "+snapshot.PixelWidth+"x"+snapshot.PixelHeight); }
        UpdateLayout(); transitionPrepared=true;
        Program.Log("shared-logo expansion prepared at assembly scale=1, blur=0, opacity=1; final radius="+(int)finalRadius+"; V remains at fixed screen anchor; page pixels="+sceneWidth+"x"+sceneHeight);
        Program.Log("expansion including logo blur bounded to actual main window; viewport="+sceneLeft+","+sceneTop+","+sceneWidth+","+sceneHeight);
        } finally { transitionStarting=false; }
    }
    private void MaintainMainHidden() {
        long style=Native.GetWindowLongPtr(hwnd,-20).ToInt64();
        if((style&0x80000L)==0) Native.SetWindowLongPtr(hwnd,-20,new IntPtr(style|0x80000L));
        uint key,flags; byte alpha;
        if(!Native.GetLayeredWindowAttributes(hwnd,out key,out alpha,out flags) || alpha!=0) Native.SetLayeredWindowAttributes(hwnd,0,0,2);
        Native.RECT box; if(Native.GetWindowRgnBox(hwnd,out box)!=1) Program.EmptyRegion(hwnd);
    }
    private void SetLiveRevealRegion(double radius) {
        Native.RECT bounds; Native.GetWindowRect(hwnd,out bounds);
        double sx=(mainRect.Right-mainRect.Left)/sceneWidth, sy=(mainRect.Bottom-mainRect.Top)/sceneHeight;
        IntPtr region;
        if(HexagonReveal){var points=LogoPoints(centerX,centerY,radius).Select(p=>new Native.POINT { X=(int)Math.Round(p.X*sx)+mainRect.Left-bounds.Left,Y=(int)Math.Round(p.Y*sy)+mainRect.Top-bounds.Top }).ToArray();region=Native.CreatePolygonRgn(points,points.Length,1);}
        else region=Native.CreateEllipticRgn((int)Math.Floor((centerX-radius)*sx)+mainRect.Left-bounds.Left,(int)Math.Floor((centerY-radius)*sy)+mainRect.Top-bounds.Top,(int)Math.Ceiling((centerX+radius)*sx)+mainRect.Left-bounds.Left,(int)Math.Ceiling((centerY+radius)*sy)+mainRect.Top-bounds.Top);
        if(region==IntPtr.Zero || Native.SetWindowRgn(hwnd,region,true)==0) { if(region!=IntPtr.Zero) Native.DeleteObject(region); throw new InvalidOperationException("Cannot apply native logo outline reveal"); }
        Native.SetLayeredWindowAttributes(hwnd,0,255,2);
    }
    private void SaveExpansionEvidence(double t) {
        foreach(int threshold in new [] {0,40,120,200,300,400,440,500,560}) {
            string key=threshold.ToString(CultureInfo.InvariantCulture);
            if(t>=threshold && !evidenceStages.Contains(key)) {
                evidenceStages.Add(key); SaveFrame("expand-"+key+"ms.png");
                Native.RECT box; int regionKind=Native.GetWindowRgnBox(hwnd,out box);
                Program.Log("mask evidence t="+(int)t+"; region kind="+regionKind+"; viewport covered="+CoversWindow(revealScene.Clip,sceneWidth,sceneHeight)+"; V width="+vLayer.ActualWidth+"; transform identity="+vLayer.RenderTransform.Value.IsIdentity+"; screen anchor drift="+maximumAnchorDrift+"; snapshot opacity="+page.Opacity);
                break;
            }
        }
    }
    private static double Clamp(double v) { return Math.Max(0,Math.Min(1,v)); }
    private static double Smooth(double t) { return t*t*(3-2*t); }
    private Geometry RevealClip(double cx,double cy,double radius) {return HexagonReveal?LogoClip(cx,cy,radius):(Geometry)new EllipseGeometry(new Point(cx,cy),radius,radius);}
    private Geometry WindowBoundedLogoClip(double radius) {
        // Clip after cubeEffects applies its blur, so neither the enlarged faces nor
        // their glow can spill beyond the restored window's actual client bounds.
        var viewport=new RectangleGeometry(new Rect(sceneLeft,sceneTop,sceneWidth,sceneHeight));
        var clip=new CombinedGeometry(GeometryCombineMode.Intersect,RevealClip(anchorX,anchorY,radius),viewport);
        clip.Freeze(); return clip;
    }
    private static Point[] LogoPoints(double cx,double cy,double radius) {
        return new [] {new Point(cx,cy-radius*230/256),new Point(cx+radius*211/256,cy-radius*113/256),new Point(cx+radius*211/256,cy+radius*114/256),new Point(cx,cy+radius*230/256),new Point(cx-radius*211/256,cy+radius*114/256),new Point(cx-radius*211/256,cy-radius*113/256)};
    }
    private static Geometry LogoClip(double cx,double cy,double radius) {
        var points=LogoPoints(cx,cy,radius);var geometry=new StreamGeometry();
        using(var path=geometry.Open()) { path.BeginFigure(points[0],true,true);path.PolyLineTo(points.Skip(1).ToArray(),true,false); }
        geometry.Freeze();return geometry;
    }
    private double LogoCoverRadius(double width,double height,double cx,double cy) {
        Point[] vertices=LogoPoints(0,0,1),corners={new Point(-cx,-cy),new Point(width-cx,-cy),new Point(width-cx,height-cy),new Point(-cx,height-cy)};
        double radius=logoSize/2;
        for(int i=0;i<vertices.Length;i++) { Point a=vertices[i],b=vertices[(i+1)%vertices.Length];double ex=b.X-a.X,ey=b.Y-a.Y,den=ex*a.Y-ey*a.X;foreach(Point p in corners)radius=Math.Max(radius,(ex*p.Y-ey*p.X)/den); }
        return radius+3;
    }
    private static bool CoversWindow(Geometry geometry,double width,double height) {
        return geometry!=null && new [] {new Point(0,0),new Point(width,0),new Point(width,height),new Point(0,height)}.All(p=>geometry.FillContains(p));
    }
    private void SaveFrame(string name) {
        savingEvidence=true;
        time.Stop();
        try { var bmp=new RenderTargetBitmap(Math.Max(1,(int)ActualWidth),Math.Max(1,(int)ActualHeight),96,96,PixelFormats.Pbgra32); bmp.Render(root); SaveBitmap(bmp,name); } catch(Exception e) { Program.Log("diagnostic frame: "+e.Message); }
        finally { time.Start(); savingEvidence=false; }
    }
    private void SaveBitmap(BitmapSource bitmap,string name) { var encoder=new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap)); using(var stream=File.Create(System.IO.Path.Combine(Program.Evidence,name))) encoder.Save(stream); }
    private static BitmapSource CaptureWindow(IntPtr window) {
        Native.RECT rect; if(!Native.GetWindowRect(window,out rect)) return null;
        int width=rect.Right-rect.Left,height=rect.Bottom-rect.Top;
        if(width<1||height<1||width>16384||height>16384) return null;
        using(var bitmap=new Drawing.Bitmap(width,height,Drawing.Imaging.PixelFormat.Format32bppArgb)) {
            using(var graphics=Drawing.Graphics.FromImage(bitmap)) {
                IntPtr dc=graphics.GetHdc(); bool success; try { success=Native.PrintWindow(window,dc,2); } finally { graphics.ReleaseHdc(dc); }
                if(!success) { Program.Log("PrintWindow returned false"); return null; }
            }
            // Reject blank captures, so a failed GPU capture never leaves a black screen covering the application.
            var colors=new HashSet<int>(); for(int y=height/20;y<height;y+=Math.Max(1,height/12)) for(int x=width/20;x<width;x+=Math.Max(1,width/16)) colors.Add(bitmap.GetPixel(x,y).ToArgb());
            if(colors.Count<4) { Program.Log("blank capture rejected; colors="+colors.Count); return null; }
            IntPtr handle=bitmap.GetHbitmap(); try {
                BitmapSource source=Imaging.CreateBitmapSourceFromHBitmap(handle,IntPtr.Zero,Int32Rect.Empty,BitmapSizeOptions.FromEmptyOptions());
                Native.RECT client; Native.POINT origin=new Native.POINT();
                if(Native.GetClientRect(window,out client) && Native.ClientToScreen(window,ref origin)) {
                    int x=origin.X-rect.Left,y=origin.Y-rect.Top;
                    if(x>=0&&y>=0&&client.Right>0&&client.Bottom>0&&x+client.Right<=width&&y+client.Bottom<=height) source=new CroppedBitmap(source,new Int32Rect(x,y,client.Right,client.Bottom));
                }
                source.Freeze(); return source;
            } finally { Native.DeleteObject(handle); }
        }
    }
}

internal static class Native {
    internal delegate bool EnumWindowsDelegate(IntPtr hwnd,IntPtr param);
    internal delegate void WinEventDelegate(IntPtr hook,uint type,IntPtr hwnd,int objectId,int childId,uint thread,uint stamp);
    [StructLayout(LayoutKind.Sequential)] internal struct RECT { internal int Left,Top,Right,Bottom; }
    [StructLayout(LayoutKind.Sequential)] internal struct POINT { internal int X,Y; }
    [DllImport("user32.dll")] internal static extern bool EnumWindows(EnumWindowsDelegate callback,IntPtr param);
    [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] internal static extern int GetWindowText(IntPtr hwnd,StringBuilder text,int maximum);
    [DllImport("user32.dll")] internal static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
    [DllImport("user32.dll")] internal static extern bool GetWindowRect(IntPtr hwnd,out RECT rect);
    [DllImport("user32.dll")] internal static extern bool GetClientRect(IntPtr hwnd,out RECT rect);
    [DllImport("user32.dll")] internal static extern bool ClientToScreen(IntPtr hwnd,ref POINT point);
    [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")] internal static extern IntPtr GetWindowLongPtr(IntPtr hwnd,int index);
    [DllImport("user32.dll",EntryPoint="SetWindowLongPtrW")] internal static extern IntPtr SetWindowLongPtr(IntPtr hwnd,int index,IntPtr value);
    [DllImport("user32.dll",SetLastError=true)] internal static extern bool SetLayeredWindowAttributes(IntPtr hwnd,uint key,byte alpha,uint flags);
    [DllImport("user32.dll")] internal static extern bool GetLayeredWindowAttributes(IntPtr hwnd,out uint key,out byte alpha,out uint flags);
    [DllImport("user32.dll")] internal static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] internal static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] internal static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] internal static extern bool ShowWindow(IntPtr hwnd,int command);
    [DllImport("user32.dll")] internal static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] internal static extern bool RedrawWindow(IntPtr hwnd,IntPtr rect,IntPtr region,uint flags);
    [DllImport("user32.dll")] internal static extern IntPtr SetWinEventHook(uint min,uint max,IntPtr module,WinEventDelegate callback,uint pid,uint tid,uint flags);
    [DllImport("user32.dll")] internal static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] internal static extern bool PrintWindow(IntPtr hwnd,IntPtr dc,uint flags);
    [DllImport("user32.dll")] internal static extern int GetWindowRgn(IntPtr hwnd,IntPtr region);
    [DllImport("user32.dll")] internal static extern int GetWindowRgnBox(IntPtr hwnd,out RECT rect);
    [DllImport("user32.dll")] internal static extern int SetWindowRgn(IntPtr hwnd,IntPtr region,bool redraw);
    [DllImport("gdi32.dll")] internal static extern IntPtr CreateRectRgn(int left,int top,int right,int bottom);
    [DllImport("gdi32.dll")] internal static extern IntPtr CreateEllipticRgn(int left,int top,int right,int bottom);
    [DllImport("gdi32.dll")] internal static extern uint GetRegionData(IntPtr region,uint count,byte[] data);
    [DllImport("gdi32.dll")] internal static extern IntPtr ExtCreateRegion(IntPtr transform,uint count,byte[] data);
    [DllImport("gdi32.dll")] internal static extern IntPtr CreatePolygonRgn(POINT[] points,int count,int mode);
    [DllImport("dwmapi.dll")] internal static extern int DwmFlush();
    [DllImport("gdi32.dll")] internal static extern bool DeleteObject(IntPtr obj);
}
