using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

internal sealed class CustomStartupAnimation {
    internal readonly Grid Visual=new Grid();
    internal double Size=120,Duration=360;
    internal bool Hexagon;
    internal string Kind;
    private readonly List<Layer> layers=new List<Layer>();
    private bool image;
    private sealed class Frame {
        internal double Time,X,Y,Scale=1,Rotation,Opacity=1,Draw=1;
    }
    private sealed class Layer {
        internal System.Windows.Shapes.Path Path;
        internal ScaleTransform Scale;
        internal RotateTransform Rotation;
        internal TranslateTransform Translation;
        internal Frame[] Frames;
        internal double DashLength;
        internal bool DrawStroke;
    }
    private static Dictionary<string,object> Obj(object value) { var map=value as Dictionary<string,object>;if(map==null)throw new FormatException("Expected object");return map; }
    private static object Value(Dictionary<string,object> map,string key) { object value;return map.TryGetValue(key,out value)?value:null; }
    private static string Text(Dictionary<string,object> map,string key,string fallback="") { return Value(map,key) as string ?? fallback; }
    private static object[] Array(object value) { var result=value as object[];if(result==null)throw new FormatException("Expected array");return result; }
    private static double Number(Dictionary<string,object> map,string key,double fallback,double min,double max) {
        var value=Value(map,key);if(value==null)return fallback;
        if(!(value is int || value is long || value is double || value is decimal))throw new FormatException("Expected numeric "+key);
        double n=Convert.ToDouble(value,CultureInfo.InvariantCulture);if(Double.IsNaN(n)||Double.IsInfinity(n))throw new FormatException("Invalid number");return Math.Max(min,Math.Min(max,n));
    }
    private static Brush Paint(string value) {
        if(value=="none")return null;
        if(!Regex.IsMatch(value,"^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$"))throw new FormatException("Invalid template color");
        byte r=Byte.Parse(value.Substring(1,2),NumberStyles.HexNumber),g=Byte.Parse(value.Substring(3,2),NumberStyles.HexNumber),b=Byte.Parse(value.Substring(5,2),NumberStyles.HexNumber),a=value.Length==9?Byte.Parse(value.Substring(7,2),NumberStyles.HexNumber):(byte)255;
        var brush=new SolidColorBrush(Color.FromArgb(a,r,g,b));brush.Freeze();return brush;
    }
    internal static CustomStartupAnimation Load(string dataDir,out double logoSize) {
        logoSize=120;
        try {
            string path=System.IO.Path.Combine(dataDir,"store.json");
            if(!File.Exists(path))return null;
            var serializer=new JavaScriptSerializer {MaxJsonLength=24*1024*1024,RecursionLimit=128};
            Dictionary<string,object> settings;
            string diagnostic=Program.Diagnostic?System.IO.Path.Combine(Program.Evidence,"custom-config.json"):null;
            if(diagnostic!=null&&File.Exists(diagnostic)) settings=Obj(serializer.DeserializeObject(File.ReadAllText(diagnostic)));
            else { var store=Obj(serializer.DeserializeObject(File.ReadAllText(path)));object raw;if(!store.TryGetValue("versepc_startup_animation_v1",out raw))return null;settings=Obj(raw); }
            logoSize=Number(settings,"size",120,96,320);
            if(Text(settings,"mode")!="custom")return null;
            var custom=Obj(Value(settings,"custom"));var result=new CustomStartupAnimation();
            result.Size=logoSize;result.Visual.Width=result.Size;result.Visual.Height=result.Size;result.Kind=Text(custom,"type");
            if(result.Kind=="image") {
                string url=Text(custom,"dataUrl");const string prefix="data:image/png;base64,";
                if(!url.StartsWith(prefix,StringComparison.Ordinal)||url.Length>3500000)throw new FormatException("Invalid stored image");
                byte[] bytes=Convert.FromBase64String(url.Substring(prefix.Length));
                var bitmap=new BitmapImage();using(var stream=new MemoryStream(bytes)){bitmap.BeginInit();bitmap.CacheOption=BitmapCacheOption.OnLoad;bitmap.StreamSource=stream;bitmap.EndInit();bitmap.Freeze();}
                if(bitmap.PixelWidth<1||bitmap.PixelHeight<1||bitmap.PixelWidth>2048||bitmap.PixelHeight>2048)throw new FormatException("Image exceeds supported size");
                result.Visual.Children.Add(new Image {Source=bitmap,Stretch=Stretch.Uniform});result.image=true;
            } else if(result.Kind=="template") result.BuildTemplate(Obj(Value(custom,"template")));
            else throw new FormatException("Unknown custom animation type");
            result.Update(0);Program.Log("custom startup loaded: "+result.Kind+"; size="+result.Size+"; duration="+result.Duration+"ms; layers="+result.layers.Count);return result;
        } catch(Exception error) { Program.Log("custom startup invalid; restored default animation: "+error.GetType().Name+": "+error.Message);return null; }
    }
    private void BuildTemplate(Dictionary<string,object> template) {
        if(Text(template,"format")!="versepc-startup-animation"||Number(template,"version",0,0,100)!=1)throw new FormatException("Unsupported animation template version");
        var viewBox=Array(Value(template,"viewBox"));if(viewBox.Length!=2)throw new FormatException("Invalid template viewBox");
        double width=Convert.ToDouble(viewBox[0]),height=Convert.ToDouble(viewBox[1]);if(width<16||width>2048||height<16||height>2048)throw new FormatException("Template dimensions out of range");
        Duration=Number(template,"duration",600,120,4000);Hexagon=Text(template,"reveal")=="hexagon";
        var items=Array(Value(template,"layers"));if(items.Length<1||items.Length>24)throw new FormatException("Template needs 1..24 layers");
        var canvas=new Canvas {Width=width,Height=height};Visual.Children.Add(new Viewbox {Child=canvas,Stretch=Stretch.Uniform});
        foreach(object item in items) {
            var entry=Obj(item);string d=Text(entry,"d");if(Text(entry,"type")!="path"||d.Length==0||d.Length>24000)throw new FormatException("Invalid template path");
            Geometry geometry=Geometry.Parse(d);geometry.Freeze();
            var path=new System.Windows.Shapes.Path {Data=geometry,Fill=Paint(Text(entry,"fill","none")),Stroke=Paint(Text(entry,"stroke","none")),StrokeThickness=Number(entry,"strokeWidth",3,.1,256),StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeLineJoin=PenLineJoin.Round};
            if(path.Fill==null&&path.Stroke==null)throw new FormatException("Template layer is invisible");
            var layer=new Layer {Path=path,Scale=new ScaleTransform(1,1,width/2,height/2),Rotation=new RotateTransform(0,width/2,height/2),Translation=new TranslateTransform(),DrawStroke=path.Stroke!=null};
            var transform=new TransformGroup();transform.Children.Add(layer.Scale);transform.Children.Add(layer.Rotation);transform.Children.Add(layer.Translation);path.RenderTransform=transform;
            var frames=Array(Value(entry,"keyframes"));if(frames.Length<2||frames.Length>32)throw new FormatException("Invalid keyframe count");
            double previous=-1;var list=new List<Frame>();foreach(var value in frames) {
                var f=Obj(value);double time=Number(f,"time",-1,-1,Duration+1);if(time<0||time>Duration||time<=previous)throw new FormatException("Invalid keyframe order");previous=time;
                list.Add(new Frame {Time=time,X=Number(f,"x",0,-4096,4096),Y=Number(f,"y",0,-4096,4096),Scale=Number(f,"scale",1,.01,8),Rotation=Number(f,"rotation",0,-3600,3600),Opacity=Number(f,"opacity",1,0,1),Draw=Number(f,"draw",1,0,1)});
            }
            layer.Frames=list.ToArray();
            if(layer.DrawStroke) {
                double length=0;var flattened=geometry.GetFlattenedPathGeometry(.05,ToleranceType.Absolute);foreach(var figure in flattened.Figures){Point p=figure.StartPoint;foreach(var segment in figure.Segments){var line=segment as PolyLineSegment;if(line!=null)foreach(Point end in line.Points){length+=(end-p).Length;p=end;}var single=segment as LineSegment;if(single!=null){length+=(single.Point-p).Length;p=single.Point;}}if(figure.IsClosed)length+=(figure.StartPoint-p).Length;}
                layer.DashLength=length/path.StrokeThickness;path.StrokeDashArray=new DoubleCollection {layer.DashLength,layer.DashLength+1};
            }
            layers.Add(layer);canvas.Children.Add(path);
        }
    }
    internal void Update(double milliseconds) {
        if(image) { double t=Math.Max(0,Math.Min(1,milliseconds/Duration));Visual.Opacity=t*t*(3-2*t);return; }
        foreach(var layer in layers) {
            Frame value=layer.Frames[0];
            for(int i=1;i<layer.Frames.Length;i++) { Frame a=layer.Frames[i-1],b=layer.Frames[i];if(milliseconds<=a.Time){value=a;break;}if(milliseconds<b.Time){double p=(milliseconds-a.Time)/(b.Time-a.Time);p=p*p*(3-2*p);value=new Frame {X=a.X+(b.X-a.X)*p,Y=a.Y+(b.Y-a.Y)*p,Scale=a.Scale+(b.Scale-a.Scale)*p,Rotation=a.Rotation+(b.Rotation-a.Rotation)*p,Opacity=a.Opacity+(b.Opacity-a.Opacity)*p,Draw=a.Draw+(b.Draw-a.Draw)*p};break;}value=b;}
            layer.Translation.X=value.X;layer.Translation.Y=value.Y;layer.Scale.ScaleX=layer.Scale.ScaleY=value.Scale;layer.Rotation.Angle=value.Rotation;layer.Path.Opacity=value.Opacity;
            if(layer.DrawStroke)layer.Path.StrokeDashOffset=layer.DashLength*(1-value.Draw);
            layer.Path.Visibility=layer.Path.Fill==null&&value.Draw<=.00001?Visibility.Hidden:Visibility.Visible;
        }
    }
}
