using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public sealed class TsugiFrameHold : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; public Point(int x,int y){X=x;Y=y;} }
    [StructLayout(LayoutKind.Sequential)] struct Size { public int Width,Height; public Size(int w,int h){Width=w;Height=h;} }
    [StructLayout(LayoutKind.Sequential, Pack=1)] struct Blend { public byte Operation, Flags, Alpha, Format; }
    [DllImport("user32.dll",SetLastError=true)]
    static extern bool UpdateLayeredWindow(IntPtr wnd,IntPtr dst,ref Point location,ref Size size,IntPtr src,ref Point origin,
                                           uint colorKey,ref Blend blend,uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr w);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr w,IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleBitmap(IntPtr dc,int width,int height);
    [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr Hwnd; public uint Id; public IntPtr W, L; public uint Time; public int X, Y; public uint Private; }
    [StructLayout(LayoutKind.Sequential)] struct Paint {
        public IntPtr DC;
        public int Erase;
        public Rect Bounds;
        public int Restore, IncUpdate;
        public long Reserved1, Reserved2, Reserved3, Reserved4;
    }
    delegate IntPtr Proc(IntPtr window, uint message, IntPtr wp, IntPtr lp);
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct WindowClass {
        public uint Size, Style;
        public Proc Callback;
        public int ClassExtra, WindowExtra;
        public IntPtr Instance, Icon, Cursor, Background;
        public string MenuName, ClassName;
        public IntPtr IconSmall;
    }
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern ushort RegisterClassEx(ref WindowClass wc);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool UnregisterClass(string name, IntPtr instance);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateWindowEx(uint ex, string cls, string name, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll")] static extern IntPtr DefWindowProcW(IntPtr w, uint m, IntPtr a, IntPtr b);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr mode);
    [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr w, UIntPtr id, uint milliseconds, IntPtr proc);
    [DllImport("user32.dll")] static extern int GetMessageW(out Msg msg, IntPtr w, uint low, uint high);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref Msg msg);
    [DllImport("user32.dll")] static extern void PostQuitMessage(int exitCode);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);
    [DllImport("user32.dll")] static extern bool RedrawWindow(IntPtr w, IntPtr update, IntPtr region, uint flags);
    [DllImport("user32.dll")] static extern IntPtr BeginPaint(IntPtr w, out Paint paint);
    [DllImport("user32.dll")] static extern bool EndPaint(IntPtr w, ref Paint paint);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int mode);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr dest, int x, int y, int w, int h, IntPtr src, int sx, int sy, int sw, int sh, uint rop);

    const uint PauseTimeout = 1100;
    readonly IntPtr parent;
    readonly IntPtr bitmap;
    readonly int sourceWidth, sourceHeight;
    readonly ManualResetEventSlim ready = new ManualResetEventSlim();
    readonly Thread worker;
    readonly Stopwatch clock = new Stopwatch();
    readonly Proc callback;
    IntPtr overlay;
    readonly int targetX, targetY, width, height;
    int paints, resizes, paintedMilliseconds;
    string failure;
    bool started;
    bool disposed;

    public int PaintCount { get { return Volatile.Read(ref paints); } }
    public int ResizeCount { get { return Volatile.Read(ref resizes); } }
    public int Elapsed { get { return (int)clock.ElapsedMilliseconds; } }

    // Takes ownership of the bitmap; only the dedicated window thread frees it.
    public TsugiFrameHold(IntPtr parentWindow, IntPtr ownedBitmap, int w, int h, int x, int y, int targetWidth, int targetHeight) {
        parent=parentWindow; bitmap=ownedBitmap; sourceWidth=w; sourceHeight=h;
        targetX=x; targetY=y; width=targetWidth; height=targetHeight; callback=Dispatch;
        worker=new Thread(Run) { IsBackground=true, Name="TSUGI diagnostic frame hold" };
        worker.SetApartmentState(ApartmentState.STA);
        try { worker.Start(); started=true; } catch { DeleteObject(bitmap); throw; }
        if(!ready.Wait(1200) || overlay==IntPtr.Zero || failure!=null) {
            Dispose();
            throw new InvalidOperationException(failure ?? "Could not stage the retained-frame window");
        }
    }

    void Run() {
        var instance=GetModuleHandle(null);
        var name="TSUGI_Frame_Hold_"+Guid.NewGuid().ToString("N");
        var cls=new WindowClass { Size=(uint)Marshal.SizeOf<WindowClass>(), ClassName=name, Callback=callback, Instance=instance };
        try {
            SetThreadDpiAwarenessContext(new IntPtr(-4));
            if(RegisterClassEx(ref cls)==0) throw new InvalidOperationException("RegisterClassEx "+Marshal.GetLastWin32Error());
            // Owned popup, not a child of the DWM image that was held at the old size.
            // Pre-size and paint the entire layered surface before it becomes visible.
            overlay=CreateWindowEx(0x08000000|0x00080000|0x80|0x20, name, null,
                0x80000000u, targetX,targetY,width,height,parent,IntPtr.Zero,instance,IntPtr.Zero);
            if(overlay==IntPtr.Zero) throw new InvalidOperationException("CreateWindowEx "+Marshal.GetLastWin32Error());
            clock.Start();
            PaintLayer();
            if(!SetWindowPos(overlay,IntPtr.Zero,targetX,targetY,width,height,0x0010|0x0040|0x0200))
                throw new InvalidOperationException("Cannot show the independent snapshot");
            if(SetTimer(overlay,new UIntPtr(1),10,IntPtr.Zero)==UIntPtr.Zero)
                throw new InvalidOperationException("Cannot start overlay resize tracking");
            ready.Set();
            Msg message;
            while(GetMessageW(out message,IntPtr.Zero,0,0)>0) DispatchMessageW(ref message);
        } catch(Exception error) { failure=error.Message; }
        finally {
            if(overlay!=IntPtr.Zero && IsWindow(overlay)) DestroyWindow(overlay);
            overlay=IntPtr.Zero;
            UnregisterClass(name,instance);
            DeleteObject(bitmap);
            ready.Set();
        }
    }

    IntPtr Dispatch(IntPtr window,uint msg,IntPtr wp,IntPtr lp) {
        if(msg==0x84) return new IntPtr(-1); // transparent hit testing
        if(msg==0x21) return new IntPtr(3);  // MA_NOACTIVATE
        if(msg==0x14) return new IntPtr(1);  // WM_ERASEBKGND handled by the complete blit
        if(msg==0x10) { DestroyWindow(window); return IntPtr.Zero; }
        if(msg==0x02) { PostQuitMessage(0); return IntPtr.Zero; }
        if(msg==0x113) {
            if(!IsWindow(parent) || clock.ElapsedMilliseconds>PauseTimeout) DestroyWindow(window);
            return IntPtr.Zero;
        }
        return DefWindowProcW(window,msg,wp,lp);
    }

    void PaintLayer() {
        var screen=GetDC(IntPtr.Zero);
        if(screen==IntPtr.Zero) throw new InvalidOperationException("Cannot access a compatible display DC");
        IntPtr source=IntPtr.Zero, composed=IntPtr.Zero, resized=IntPtr.Zero;
        IntPtr oldSource=IntPtr.Zero, oldResized=IntPtr.Zero;
        try {
            source=CreateCompatibleDC(screen);
            composed=CreateCompatibleDC(screen);
            resized=CreateCompatibleBitmap(screen,width,height);
            if(source==IntPtr.Zero || composed==IntPtr.Zero || resized==IntPtr.Zero)
                throw new InvalidOperationException("Cannot allocate the pre-sized surface");
            oldSource=SelectObject(source,bitmap);
            oldResized=SelectObject(composed,resized);
            SetStretchBltMode(composed,3);
            const int topStrip=44, captionStrip=148;
            bool complete=width>captionStrip && sourceWidth>captionStrip && height>topStrip && sourceHeight>topStrip &&
                StretchBlt(composed,0,topStrip,width,height-topStrip,source,0,topStrip,sourceWidth,sourceHeight-topStrip,0x00CC0020) &&
                StretchBlt(composed,0,0,width-captionStrip,topStrip,source,0,0,sourceWidth-captionStrip,topStrip,0x00CC0020) &&
                StretchBlt(composed,width-captionStrip,0,captionStrip,topStrip,source,sourceWidth-captionStrip,0,captionStrip,topStrip,0x00CC0020);
            if(!complete) throw new InvalidOperationException("Could not fill every pixel of the retained image");
            var point=new Point(targetX,targetY);
            var zero=new Point(0,0);
            var size=new Size(width,height);
            var alpha=new Blend { Alpha=255 };
            if(!UpdateLayeredWindow(overlay,screen,ref point,ref size,composed,ref zero,0,ref alpha,2))
                throw new InvalidOperationException("UpdateLayeredWindow "+Marshal.GetLastWin32Error());
            Interlocked.Increment(ref paints);
            Interlocked.Increment(ref resizes);
            Interlocked.Exchange(ref paintedMilliseconds,Elapsed);
        } finally {
            if(oldSource!=IntPtr.Zero) SelectObject(source,oldSource);
            if(oldResized!=IntPtr.Zero) SelectObject(composed,oldResized);
            if(resized!=IntPtr.Zero) DeleteObject(resized);
            if(source!=IntPtr.Zero) DeleteDC(source);
            if(composed!=IntPtr.Zero) DeleteDC(composed);
            ReleaseDC(IntPtr.Zero,screen);
        }
    }

    public void Dispose() {
        if(disposed) return;
        disposed=true;
        var current=overlay;
        if(current!=IntPtr.Zero) PostMessageW(current,0x10,IntPtr.Zero,IntPtr.Zero);
        if(started && !worker.Join(1500)) throw new InvalidOperationException("Retained-frame worker did not exit");
        ready.Dispose();
    }
}
