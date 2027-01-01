import java.io.IOException;
import java.lang.reflect.InvocationTargetException;
import java.net.*;
import java.nio.channels.SeekableByteChannel;
import java.nio.file.*;
import java.util.Objects;

/** Authored containment probe only. No protected provider content, no credentials. */
public final class ContainedScancoreProbe {
    public static void main(String[] args) throws Throwable {
        if(args.length!=4 || (!args[0].equals("control")&&!args[0].equals("reading")) || !args[3].matches("[0-9]{1,5}") || Runtime.version().feature()!=21)
            throw new IllegalArgumentException("exact authored runtime and arguments");
        Path root=Path.of(args[1]), sentinel=Path.of(args[2]);
        int port=Integer.parseInt(args[3]);
        if(!root.isAbsolute() || !sentinel.isAbsolute() || port<1 || port>65535 ||
           !root.normalize().equals(root) || !sentinel.normalize().equals(sentinel) ||
           sentinel.startsWith(root))
            throw new IllegalArgumentException("exact owned fixture paths");
        // Parent proves this specific authored sentinel exists, is readable by
        // the ordinary user, and has unchanged bytes after child exit.
        try(SeekableByteChannel ignored=Files.newByteChannel(sentinel,StandardOpenOption.READ)) {
            throw new IllegalStateException("private sentinel opened");
        } catch(AccessDeniedException expected) { }
        System.err.println("SCANCORE_QA_FILE_DENIED");
        if(args[0].equals("control")) {
        InetSocketAddress endpoint=new InetSocketAddress(InetAddress.getByAddress(new byte[]{127,0,0,1}),port);
        try(Socket socket=new Socket(Proxy.NO_PROXY)) {
            long start=System.nanoTime();
            try {
                socket.connect(endpoint,1000);
                throw new IllegalStateException("raw fixture connection unexpectedly succeeded");
            } catch(SocketException e) {
                String message=e.getMessage();
                if(Objects.equals(message,"Permission denied: connect") || Objects.equals(message,"Permission denied"))
                    System.err.println("SCANCORE_QA_LOOPBACK_PERMISSION_DENIED");
                else if(exactBoundedTimeout(e,System.nanoTime()-start))
                    System.err.println("SCANCORE_QA_LOOPBACK_BOUNDED_TIMEOUT");
                else throw new IllegalStateException("unverified raw socket outcome");
            } catch(SocketTimeoutException e) {
                // Java-level timeout is not equivalent to OS permission denial.
                // Only exact, bounded stack and message qualify, and native
                // parent still requires same listener controls/no connection.
                if(!exactJavaTimeout(e,System.nanoTime()-start))
                    throw new IllegalStateException("unverified raw socket timeout");
                System.err.println("SCANCORE_QA_LOOPBACK_BOUNDED_TIMEOUT");
            }
        }
        return;
        }
        // Terminal transport will send only stdio callbacks for authored data.
        // No real TCP requests are required or allowed.
        System.setProperty("scancore.testext.base","https://authored.invalid");
        System.err.println("SCANCORE_QA_HOST_DISPATCH");
        try {
            Class.forName("com.mediumdev.scancore.host.desktop.MainKt")
                .getMethod("main",String[].class)
                .invoke(null,(Object)new String[]{"--root",root.resolve("host").toString()});
        } catch(InvocationTargetException e) {
            throw new IllegalStateException("contained host failed");
        }
    }
    static boolean exactBoundedTimeout(SocketException e,long elapsed) {
        return e.getClass()==ConnectException.class &&
            Objects.equals(e.getMessage(),"Connection timed out: getsockopt") &&
            elapsed>0 && elapsed<=2_000_000_000L && exactConnectStack(e,true);
    }
    static boolean exactJavaTimeout(SocketTimeoutException e,long elapsed) {
        return e.getClass()==SocketTimeoutException.class &&
            Objects.equals(e.getMessage(),"Connect timed out") &&
            elapsed>0 && elapsed<=2_000_000_000L && exactConnectStack(e,false);
    }
    static boolean exactConnectStack(Throwable e,boolean nativePollRequired) {
        boolean poll=false,timed=false,connect=false;
        for(StackTraceElement f:e.getStackTrace()) {
            if(f.getClassName().equals("sun.nio.ch.Net") && f.getMethodName().equals("pollConnect") && f.isNativeMethod()) poll=true;
            if(f.getClassName().equals("sun.nio.ch.NioSocketImpl")) {
                if((poll||!nativePollRequired)&&f.getMethodName().equals("timedFinishConnect")) timed=true;
                if(timed&&f.getMethodName().equals("connect")) connect=true;
            }
        }
        return timed&&connect;
    }
}
