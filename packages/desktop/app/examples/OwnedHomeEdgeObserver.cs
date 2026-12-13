using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Diagnostic only. Call after a known portable app and synthetic route have
// been authenticated and are already on screen. No settings or input are changed.
public static class OwnedHomeEdgeObserver {
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; public Point(int x,int y){this.x=x;this.y=y;} }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int l,t,r,b; }
    [StructLayout(LayoutKind.Sequential)] struct BitmapInfo {
        public int size,w,h; public ushort planes,bits; public uint compression,image;
        public int xppm,yppm; public uint used,important,firstColor;
    }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flag);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out Rect r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h,ref Point p);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll",SetLastError=true)] static extern IntPtr OpenInputDesktop(uint f,bool b,uint a);
    [DllImport("user32.dll",SetLastError=true)] static extern bool SetThreadDesktop(IntPtr d);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h,int idx,StringBuilder b,int sz,out int need);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h,IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc,IntPtr h);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc,ref BitmapInfo info,uint usage,out IntPtr pixels,IntPtr section,uint offset);
    [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr dest,int x,int y,int w,int h,IntPtr src,int a,int b,uint rop);
    [DllImport("gdi32.dll")] static extern bool GdiFlush();

    static bool IsTarget(IntPtr w,uint pid) {
        uint owner;
        return w!=IntPtr.Zero && GetForegroundWindow()==w && GetWindowThreadProcessId(w,out owner)!=0 && owner==pid && !IsIconic(w);
    }
    static bool OnWindow(IntPtr window,int x,int y) {
        var hit=WindowFromPoint(new Point(x,y));
        return hit==window || (hit!=IntPtr.Zero && GetAncestor(hit,2)==window);
    }
    static bool AllPointsOwned(IntPtr w,int left,int top,int width,int height) {
        foreach(int y in new[]{0,height/2,height-1})
            foreach(int x in new[]{0,width/2,width-1})
                if(!OnWindow(w,left+x,top+y)) return false;
        return true;
    }
    static bool SameGeometry(IntPtr h,Rect previous,Point position) {
        Rect r; var p=new Point(0,0);
        return GetClientRect(h,out r) && ClientToScreen(h,ref p) && r.r==previous.r && r.b==previous.b && p.x==position.x && p.y==position.y;
    }
    static int Light(IntPtr pixels,int width,int x,int y) {
        int c=Marshal.ReadInt32(pixels,4*(width*y+x));
        return Math.Max(c&255,Math.Max((c>>8)&255,(c>>16)&255));
    }

    public sealed class Observation {
        private Thread thread;
        private Exception failure;
        private readonly System.Collections.Generic.Dictionary<int,int> widths =
            new System.Collections.Generic.Dictionary<int,int>();
        public int DistinctWidths { get { return widths.Count; } }
        public string Widths {
            get {
                var values=new System.Collections.Generic.List<int>(widths.Keys);
                values.Sort();
                return string.Join("/",values);
            }
        }
        public int Frames { get; private set; }
        public Observation(IntPtr hwnd,uint process,int millis,string label) {
            thread=new Thread(delegate(){
                try { ObserveOnInputDesktop(hwnd,process,millis,label,Record); }
                catch(Exception e){failure=e;}
            });
            thread.IsBackground=true;
            thread.Start();
        }
        private void Record(int width) {
            if(width<=0) return;
            Frames++;
            int count;
            widths.TryGetValue(width,out count);
            widths[width]=count+1;
        }
        public void Join() {
            if(!thread.Join(2700))
                throw new InvalidOperationException("The private crop observer did not finish in time");
            if(failure!=null)throw failure;
        }
    }
    public static Observation Start(IntPtr hwnd,uint pid,int millis,string label) {
        if(hwnd==IntPtr.Zero || pid==0 || millis<350 || millis>2400 ||
           label==null || !System.Text.RegularExpressions.Regex.IsMatch(label,@"^(v20|current):(movies-home|aio-home):(inward|outward)$"))
            throw new ArgumentException("Only a positively identified portable Home window is supported");
        return new Observation(hwnd,pid,millis,label);
    }
    static void ObserveOnInputDesktop(IntPtr hwnd,uint pid,int millis,string label,Action<int> record) {
        var oldDesk=GetThreadDesktop(GetCurrentThreadId());
        var desk=OpenInputDesktop(0,false,0x0041);
        var name=new StringBuilder(160);int need;
        if(desk==IntPtr.Zero) throw new InvalidOperationException("Interactive desktop unavailable; no pixels read");
        try {
            if(!GetUserObjectInformation(desk,2,name,320,out need) || name.ToString()!="Default" || !SetThreadDesktop(desk))
                throw new InvalidOperationException("Interactive desktop unavailable; no pixels read");
            var oldDpi=SetThreadDpiAwarenessContext(new IntPtr(-4));
            try { ObserveInScope(hwnd,pid,millis,label,record); }
            finally { if(oldDpi!=IntPtr.Zero)SetThreadDpiAwarenessContext(oldDpi); if(oldDesk!=IntPtr.Zero)SetThreadDesktop(oldDesk); }
        } finally { CloseDesktop(desk); }
    }
    static void ObserveInScope(IntPtr hwnd,uint pid,int millis,string label,Action<int> record) {
        if(!IsTarget(hwnd,pid))throw new InvalidOperationException("Portable Home is not foreground; no pixels read");
        uint dpi=GetDpiForWindow(hwnd); if(dpi==0)dpi=96;
        int w=(int)(240*dpi/96),h=(int)(100*dpi/96);
        IntPtr screen=GetDC(IntPtr.Zero),mem=screen==IntPtr.Zero?IntPtr.Zero:CreateCompatibleDC(screen);
        IntPtr image=IntPtr.Zero,oldImage=IntPtr.Zero;
        try {
            if(mem==IntPtr.Zero)throw new InvalidOperationException("Scoped screen DC unavailable; no pixels read");
            var template=new BitmapInfo{size=40,w=w,h=-h,planes=1,bits=32};
            IntPtr pixels;
            image=CreateDIBSection(mem,ref template,0,out pixels,IntPtr.Zero,0);
            if(image==IntPtr.Zero || pixels==IntPtr.Zero)throw new InvalidOperationException("Scoped screen buffer unavailable; no pixels read");
            oldImage=SelectObject(mem,image);
            var timer=Stopwatch.StartNew();
            while(timer.ElapsedMilliseconds<millis && IsTarget(hwnd,pid)){
                record(Sample(hwnd,pid,label,timer,screen,mem,pixels,w,h,dpi));
                Thread.Sleep(9);
            }
        } finally {
            if(image!=IntPtr.Zero){SelectObject(mem,oldImage);DeleteObject(image);}
            if(mem!=IntPtr.Zero)DeleteDC(mem);
            if(screen!=IntPtr.Zero)ReleaseDC(IntPtr.Zero,screen);
        }
    }
    // No bitmap leaves this process. Return verified geometry and counts from
    // the same owned client rectangle read before and after the screen copy.
    static int Sample(IntPtr hwnd,uint pid,string label,Stopwatch timer,IntPtr screen,IntPtr mem,IntPtr pixels,int w,int h,uint dpi) {
        Rect r; var org=new Point(0,0);
        if(!IsTarget(hwnd,pid)||!GetClientRect(hwnd,out r)||!ClientToScreen(hwnd,ref org)||r.r<w||r.b<h)return 0;
        int left=org.x+r.r-w,top=org.y;
        if(!AllPointsOwned(hwnd,left,top,w,h))return 0;
        long before=timer.ElapsedMilliseconds;
        if(!BitBlt(mem,0,0,w,h,screen,left,top,0x00cc0020))return 0;
        GdiFlush();
        if(!IsTarget(hwnd,pid)||!SameGeometry(hwnd,r,org)||!AllPointsOwned(hwnd,left,top,w,h))return 0;
        int band=0;
        for(int x=w-1;x>=0;x--){
            int black=0;
            foreach(int y in new[]{62,72,82,92})
                if(Light(pixels,w,x,(int)(y*dpi/96))<=16)black++;
            if(black<3)break;
            band++;
        }
        var cap=new int[3];
        int box=(int)(8*dpi/96),cy=(int)(20*dpi/96);
        for(int i=0;i<3;i++){
            int cx=w-(int)((126-i*48)*dpi/96);
            for(int dx=-box;dx<=box;dx++)for(int dy=-box;dy<=box;dy++)
                if(Light(pixels,w,cx+dx,cy+dy)>165)cap[i]++;
        }
        Console.WriteLine(label+","+before+","+timer.ElapsedMilliseconds+","+r.r+","+r.b+","+band+","+string.Join("/",cap));
        return r.r;
    }
}
