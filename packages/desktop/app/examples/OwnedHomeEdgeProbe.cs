using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Diagnostic only. Call after a known portable app and synthetic route have
// been authenticated and are already on screen. No settings are changed.
public static class OwnedHomeEdgeProbe {
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; public Point(int x,int y){this.x=x;this.y=y;} }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int l,t,r,b; }
    [StructLayout(LayoutKind.Sequential)] struct Monitor { public uint size; public Rect full,work; public uint flags; }
    [StructLayout(LayoutKind.Sequential)] struct BitmapInfo {
        public int size,w,h; public ushort planes,bits; public uint compression,image;
        public int xppm,yppm; public uint used,important,firstColor;
    }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flag);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out Rect r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h,ref Point p);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr w,uint flags);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr m,ref Monitor data);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr w,uint m,IntPtr wp,IntPtr lp,uint flags,uint timeout,out IntPtr result);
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
    public sealed class DragResult {
        public int LiveSamples { get; set; }
        public int PlateauMs { get; set; }
        public int InitialWidth { get; set; }
        public int FinalWidth { get; set; }
    }
    public static DragResult Drag(IntPtr hwnd,uint pid,int delta,string label) {
        if(label==null || (delta!=240 && delta!=-240)
           || !System.Text.RegularExpressions.Regex.IsMatch(label,@"^(v20|current):(movies-home|aio-home):(inward|outward)$")
           || (delta>0)!=label.EndsWith(":outward",StringComparison.Ordinal))
            throw new ArgumentException("Only a bounded comparison of the two named Home pages is supported");
        if(hwnd==IntPtr.Zero || pid==0)
            throw new ArgumentException("Only a positively identified portable window is supported");
        Exception error=null;
        DragResult result=null;
        var thread=new Thread(delegate(){try{result=OnInputDesktop(hwnd,pid,delta,label);}catch(Exception e){error=e;}});
        thread.Start();thread.Join();
        if(error!=null)throw error;
        return result;
    }
    static DragResult OnInputDesktop(IntPtr hwnd,uint pid,int delta,string label) {
        var oldDesk=GetThreadDesktop(GetCurrentThreadId());
        var desk=OpenInputDesktop(0,false,0x0041);
        var name=new StringBuilder(160);int need;
        if(desk==IntPtr.Zero) throw new InvalidOperationException("Interactive desktop unavailable; no input sent");
        try {
            if(!GetUserObjectInformation(desk,2,name,320,out need) || name.ToString()!="Default" || !SetThreadDesktop(desk))
                throw new InvalidOperationException("Interactive desktop unavailable; no input sent");
            var oldDpi=SetThreadDpiAwarenessContext(new IntPtr(-4));
            try { return RunInScope(hwnd,pid,delta,label); }
            finally { if(oldDpi!=IntPtr.Zero)SetThreadDpiAwarenessContext(oldDpi); if(oldDesk!=IntPtr.Zero)SetThreadDesktop(oldDesk); }
        } finally { CloseDesktop(desk); }
    }
    static DragResult RunInScope(IntPtr hwnd,uint pid,int delta,string label) {
        Rect outer,start;
        if(!IsTarget(hwnd,pid) || IsZoomed(hwnd) || !GetWindowRect(hwnd,out outer) || !GetClientRect(hwnd,out start) || start.r<680 || start.b<390)
            throw new InvalidOperationException("Portable Home is not in a visible restored window; no input sent");
        Point pointer;
        if(!GetCursorPos(out pointer))throw new InvalidOperationException("Cannot verify cursor; no input sent");
        int x=0,y=(outer.t+outer.b)/2;
        for(int off=1;off<=18;off++){
            int candidate=outer.r-off;
            IntPtr reply;
            var packed=new IntPtr((candidate&0xffff)|((y&0xffff)<<16));
            if(OnWindow(hwnd,candidate,y) && SendMessageTimeout(hwnd,0x84,IntPtr.Zero,packed,2,70,out reply)!=IntPtr.Zero && reply.ToInt32()==11) {
                x=candidate;break;
            }
        }
        if(x==0 || !IsTarget(hwnd,pid) || (GetAsyncKeyState(1)&0x8000)!=0)
            throw new InvalidOperationException("Exact portable resize handle unavailable or pointer in use; no input sent");
        var monitor=new Monitor{size=(uint)Marshal.SizeOf(typeof(Monitor))};
        if(!GetMonitorInfo(MonitorFromWindow(hwnd,2),ref monitor) ||
           Math.Min(x,x+delta)<=monitor.work.l+2 || Math.Max(x,x+delta)>=monitor.work.r-2)
            throw new InvalidOperationException("Portable drag would leave its current display area; no input sent");
        uint dpi=GetDpiForWindow(hwnd); if(dpi==0)dpi=96;
        int w=(int)(240*dpi/96),h=(int)(100*dpi/96);
        IntPtr screen=GetDC(IntPtr.Zero),mem=screen==IntPtr.Zero?IntPtr.Zero:CreateCompatibleDC(screen);
        IntPtr image=IntPtr.Zero,oldImage=IntPtr.Zero;
        bool held=false, moved=false;
        int lastX=x;
        try {
            if(mem==IntPtr.Zero)throw new InvalidOperationException("Scoped screen DC unavailable; no input sent");
            var template=new BitmapInfo{size=40,w=w,h=-h,planes=1,bits=32};
            IntPtr pixels;
            image=CreateDIBSection(mem,ref template,0,out pixels,IntPtr.Zero,0);
            if(image==IntPtr.Zero || pixels==IntPtr.Zero)throw new InvalidOperationException("Scoped screen buffer unavailable; no input sent");
            oldImage=SelectObject(mem,image);
            var timer=Stopwatch.StartNew();
            int midFrames=0,liveSamples=0;
            long midpointFirst=-1,midpointLast=-1;
            int midpointWidth=0;
            if(!SetCursorPos(x,y))throw new InvalidOperationException("Cannot reach prospective resize handle");
            moved=true;
            if(!IsTarget(hwnd,pid)||!OnWindow(hwnd,x,y))throw new InvalidOperationException("Target lost; no click sent");
            mouse_event(2,0,0,0,UIntPtr.Zero);held=true;
            Thread.Sleep(55);
            for(int i=1;i<=28;i++) {
                Point observed;
                if(!IsTarget(hwnd,pid) || !GetCursorPos(out observed) || Math.Abs(observed.x-lastX)>3 || Math.Abs(observed.y-y)>3)
                    throw new InvalidOperationException("Input or focus changed; stopped capture");
                int step=x+delta*i/28;
                if(!SetCursorPos(step,y))throw new InvalidOperationException("Cannot reach the bounded drag point");
                lastX=step;
                long until=timer.ElapsedMilliseconds+(i==14?550:25);
                do {
                    if(!IsTarget(hwnd,pid))throw new InvalidOperationException("Focus changed; stopped capture");
                    int sampleWidth=Sample(hwnd,pid,label,timer,screen,mem,pixels,w,h,dpi);
                    int changed=sampleWidth-start.r;
                    if(sampleWidth>0 && Math.Sign(changed)==Math.Sign(delta) &&
                       Math.Abs(changed)>=12 && Math.Abs(changed)<Math.Abs(delta)-10)liveSamples++;
                    if(i==14 && Math.Abs(sampleWidth-(start.r+delta/2))<=3){
                        if(midpointWidth!=sampleWidth){midpointWidth=sampleWidth;midpointFirst=timer.ElapsedMilliseconds;midFrames=0;}
                        midFrames++;
                        midpointLast=timer.ElapsedMilliseconds;
                    }
                    Thread.Sleep(8);
                } while(timer.ElapsedMilliseconds<until);
            }
            long plateau=midpointLast-midpointFirst;
            if(midFrames<5 || plateau<365 || liveSamples<2)
                throw new InvalidOperationException("No valid held-width comparison; do not score this arm");
            mouse_event(4,0,0,0,UIntPtr.Zero);
            held=false;
            Thread.Sleep(125);
            Rect final;
            if(!IsTarget(hwnd,pid)||!GetClientRect(hwnd,out final)||
                Math.Sign(final.r-start.r)!=Math.Sign(delta)||Math.Abs(final.r-start.r)<120)
                throw new InvalidOperationException("The portable app did not reach the requested final width");
            Console.WriteLine("EXACT_DRAG_DONE "+label+" held_midpoint_frames="+midFrames);
            return new DragResult{LiveSamples=liveSamples,PlateauMs=(int)plateau,InitialWidth=start.r,FinalWidth=final.r};
        } finally {
            if(held)mouse_event(4,0,0,0,UIntPtr.Zero);
            Point observed;
            if(moved&&IsTarget(hwnd,pid)&&GetCursorPos(out observed)&&observed.x==lastX&&observed.y==y) SetCursorPos(pointer.x,pointer.y);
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
