param([string[]]$Only)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

public sealed class SnapIcons {
    private readonly Graphics g;
    private readonly Pen p;
    private readonly SolidBrush b;
    private SnapIcons(Graphics graphics, Color color) {
        g = graphics; p = new Pen(color, 1.75f); b = new SolidBrush(color);
        p.StartCap = LineCap.Round; p.EndCap = LineCap.Round; p.LineJoin = LineJoin.Round;
    }
    private PointF[] Points(float[] xy) {
        var pts = new PointF[xy.Length/2];
        for (int i=0;i<pts.Length;i++) pts[i]=new PointF(xy[i*2],xy[i*2+1]);
        return pts;
    }
    private void L(params float[] xy) { g.DrawLines(p,Points(xy)); }
    private void P(bool fill, params float[] xy) { if(fill) g.FillPolygon(b,Points(xy)); else g.DrawPolygon(p,Points(xy)); }
    private void O(float x,float y,float w,float h) { g.DrawEllipse(p,x,y,w,h); }
    private void Dot(float x,float y,float r) { g.FillEllipse(b,x-r,y-r,2*r,2*r); }
    private void R(float x,float y,float w,float h,float r,bool fill=false) {
        using(var q = new GraphicsPath()) {
            var d=r*2; q.AddArc(x,y,d,d,180,90); q.AddArc(x+w-d,y,d,d,270,90);
            q.AddArc(x+w-d,y+h-d,d,d,0,90); q.AddArc(x,y+h-d,d,d,90,90); q.CloseFigure();
            if(fill) g.FillPath(b,q); else g.DrawPath(p,q);
        }
    }
    private void B(float x,float y,float a,float c,float d,float e,float f,float h) { g.DrawBezier(p,x,y,a,c,d,e,f,h); }
    private void Icon(string name) {
        switch(name) {
        case "home": P(false,3,11,12,3.5f,21,11,19,11,19,20.5f,14.5f,20.5f,14.5f,15,9.5f,15,9.5f,20.5f,5,20.5f,5,11); break;
        case "home-on": P(true,3,10.7f,12,3.1f,21,10.7f,19.2f,10.7f,19.2f,20.5f,14.3f,20.5f,14.3f,14.3f,9.7f,14.3f,9.7f,20.5f,4.8f,20.5f,4.8f,10.7f); break;
        case "inbox": L(3,7,3,5,9,5,11,7,21,7,21,19,3,19,3,7); break;
        case "inbox-on": R(3,3,7.8f,7.8f,1.9f,true); R(13.2f,3,7.8f,7.8f,1.9f,true); R(3,13.2f,7.8f,7.8f,1.9f,true); R(13.2f,13.2f,7.8f,7.8f,1.9f,true); break;
        case "user": O(8,3,8,8); B(4,20,4,12,20,12,20,20); L(4,20,20,20); break;
        case "user-on": Dot(12,7.1f,4.25f); using(var q=new GraphicsPath()) { q.AddBezier(3.5f,21,3.5f,11.5f,20.5f,11.5f,20.5f,21); q.CloseFigure(); g.FillPath(b,q); } break;
        case "search": O(4,4,11.8f,11.8f); L(14.3f,14.3f,20.5f,20.5f); break;
        case "image": R(3.7f,4,16.6f,16,2.7f); O(7,7,3.2f,3.2f); L(4.4f,17.8f,9,13.1f,12,16,16.1f,11.9f,20,15.8f); break;
        case "mic": R(9,2.8f,6,12,3); B(5.8f,11,5.8f,20,18.2f,20,18.2f,11); L(12,17.7f,12,21); L(9,21,15,21); break;
        case "share": L(7.3f,10.6f,15.8f,6.1f); L(7.3f,13.4f,15.8f,17.9f); O(2.3f,9.5f,5,5); O(15.8f,2.3f,5,5); O(15.8f,16.7f,5,5); break;
        case "play": P(true,7,4.5f,20,12,7,19.5f); break;
        case "stop": R(5.5f,5.5f,13,13,1.7f,true); break;
        case "arrow": L(4.5f,12,19,12); L(12.8f,5.8f,19,12,12.8f,18.2f); break;
        case "plus": L(12,4.5f,12,19.5f); L(4.5f,12,19.5f,12); break;
        case "link": using(var s=new Matrix()) { s.RotateAt(-45,new PointF(12,12)); g.Transform = Combine(g.Transform,s); R(2.6f,8.8f,9.4f,6.4f,3.2f); R(12,8.8f,9.4f,6.4f,3.2f); L(9.5f,12,14.5f,12); } break;
        case "document": L(6,3,13.6f,3,18.6f,8,18.6f,21,6,21,6,3); L(13.4f,3.4f,13.4f,8.2f,18.2f,8.2f); L(9,12,15.4f,12); L(9,16,15.4f,16); break;
        case "phone": B(8,4,2,4,4,11,8,15); B(8,15,12,19,19.5f,22,20.4f,15.6f); L(20.4f,15.6f,15.7f,13.1f,13.7f,15.3f); B(13.7f,15.3f,11.7f,14.5f,9.3f,12,8.7f,10.2f); L(8.7f,10.2f,10.7f,8.4f,8,4); break;
        case "pin": B(12,21,9,17.8f,5.5f,14.3f,5.5f,9.9f); B(5.5f,9.9f,5.5f,1.4f,18.5f,1.4f,18.5f,9.9f); B(18.5f,9.9f,18.5f,14.3f,15,17.8f,12,21); O(9.7f,7.7f,4.6f,4.6f); break;
        case "clock": O(3.4f,3.4f,17.2f,17.2f); L(12,6.8f,12,12.2f,15.3f,14.3f); break;
        case "amount": L(6.5f,5,12,11.8f,17.5f,5); L(12,11.8f,12,20); L(7,12,17,12); L(7,16,17,16); break;
        case "bell": B(6,10,6,3,18,3,18,10); L(6,10,6,15,4,17,20,17,18,15,18,10); B(9.8f,20,10.7f,21.7f,13.3f,21.7f,14.2f,20); L(12,2.8f,12,4.9f); break;
        case "tag": P(false,3.4f,12.3f,11.8f,4,19.6f,4,19.6f,11.8f,11.3f,20.1f); O(14.3f,6.7f,2.5f,2.5f); break;
        case "trash": L(4,7,20,7); L(9,7,9,4.5f,15,4.5f,15,7); L(6.3f,7.5f,7.2f,20,16.8f,20,17.7f,7.5f); L(10,10.5f,10.3f,17); L(14,10.5f,13.7f,17); break;
        case "settings": P(false,9.7f,3.5f,14.3f,3.5f,14.8f,6,17.1f,7.2f,19.6f,6.7f,21.6f,10.2f,19.7f,12,19.7f,14.1f,21,15.7f,18.7f,19.1f,16.2f,18.6f,14.6f,19.3f,14.2f,21,9.8f,21,9.3f,18.9f,7.4f,18.1f,4.9f,18.6f,2.9f,15.1f,4.7f,13.3f,4.7f,11,2.9f,9.2f,5.1f,6,7.5f,6.7f,9.2f,5.7f); O(9,9.1f,6,6); break;
        case "chevron": L(9,5.5f,15,12,9,18.5f); break;
        case "back": L(15,5.5f,9,12,15,18.5f); break;
        case "ellipsis": Dot(5,12,1.55f); Dot(12,12,1.55f); Dot(19,12,1.55f); break;
        case "filter": P(false,3.5f,5,20.5f,5,14,12,14,18,10,20,10,12); break;
        case "check": L(4.5f,12,9.5f,17,19.5f,7); break;
        case "close": L(6,6,18,18); L(18,6,6,18); break;
        case "copy": R(8,7.8f,11,12.5f,2); L(15.4f,4.6f,5.1f,4.6f,5.1f,16.6f); break;
        case "clipboard": L(8,5.8f,5,5.8f,5,21,19,21,19,5.8f,16,5.8f); R(8,3,8,5.2f,1.4f); L(9,12.5f,15,12.5f); L(9,16.5f,15,16.5f); break;
        case "edit": P(false,5,15,14.9f,5.1f,18.9f,9,9,19,4.3f,19.7f); L(12.9f,7.2f,16.8f,11.2f); break;
        case "info": O(3.5f,3.5f,17,17); Dot(12,8,1); L(12,11.2f,12,16.5f); break;
        case "star": Star(false); break;
        case "star-on": Star(true); break;
        default: throw new Exception("Unknown icon: " + name);
        }
    }
    private Matrix Combine(Matrix a, Matrix b) { var result=a.Clone(); result.Multiply(b,MatrixOrder.Prepend); a.Dispose(); return result; }
    private void Star(bool fill) { P(fill,12,3.1f,14.6f,8.6f,20.8f,9.4f,16.3f,13.8f,17.4f,19.8f,12,16.9f,6.6f,19.8f,7.7f,13.8f,3.2f,9.4f,9.4f,8.6f); }
    public static void Write(string root,string file,string shape,string hex) {
        using(var img=new Bitmap(72,72,PixelFormat.Format32bppArgb)) using(var gr=Graphics.FromImage(img)) {
            gr.SmoothingMode=SmoothingMode.AntiAlias; gr.ScaleTransform(3,3);
            var icon=new SnapIcons(gr,ColorTranslator.FromHtml(hex));
            try { icon.Icon(shape); img.Save(Path.Combine(root,file+".png"),ImageFormat.Png); }
            finally { icon.p.Dispose(); icon.b.Dispose(); }
        }
    }
}
"@
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../miniprogram/assets/icons'))
[void][IO.Directory]::CreateDirectory($root)
$dark = '#1B1B1D'; $gray = '#69696F'; $white = '#FFFFFF'
if ($Only) {
    foreach ($item in $Only) { [SnapIcons]::Write($root,$item,$item,$dark) }
    return
}
foreach ($item in @('home','inbox','user')) {
    [SnapIcons]::Write($root,"tab-$item",$item,$gray)
    [SnapIcons]::Write($root,"tab-$item-on","$item-on",$dark)
}
foreach ($item in @('search','image','link','arrow','plus','inbox','document','phone','pin','clock','amount','bell','tag','trash','settings','chevron','back','ellipsis','filter','check','close','copy','clipboard','edit','info','star','mic','share','play','stop')) {
    [SnapIcons]::Write($root,$item,$item,$dark)
}
foreach($item in @('arrow','plus','close')) { [SnapIcons]::Write($root,"$item-white",$item,$white) }
[SnapIcons]::Write($root,'star-on','star-on','#E6A449')
[SnapIcons]::Write($root,'bell-warm','bell','#A16538')
