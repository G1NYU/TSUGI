// Authored QA only. The caller must attest OS containment before launching.
// No SecurityManager; JDK 25 deliberately removed that obsolete mechanism.
// The only actual socket attempt is to a caller-owned IPv4 loopback listener.
import java.net.*;
import java.util.Objects;

public final class ContainedRedoProbe {
    public static void main(String[] args) throws Throwable {
        System.err.println("REDO_QA_JAVA_PHASE main-entered");
        try {
            run(args);
        } catch(Throwable failure) {
            // Fixed categories only, never raw exception text. Rethrow unchanged.
            String kind= failure instanceof SocketTimeoutException ? "main-socket-timeout" :
                failure instanceof SocketException ? "main-socket-exception" :
                failure instanceof java.lang.reflect.InvocationTargetException ? "main-target-exception" :
                failure instanceof ReflectiveOperationException ? "main-reflection-exception" :
                failure instanceof LinkageError ? "main-linkage-error" :
                failure instanceof IllegalArgumentException ? "main-argument-error" :
                failure instanceof IllegalStateException ? "main-state-error" :
                failure instanceof SecurityException ? "main-security-error" : "main-other";
            System.err.println("REDO_QA_JAVA_FAILURE "+kind);
            throw failure;
        }
    }

    static void run(String[] args) throws Exception {
        if(args.length!=2 || !args[1].matches("[0-9]{1,5}")) throw new IllegalArgumentException("probe arguments");
        int port=Integer.parseInt(args[1]);
        if(port<1 || port>65535 || Runtime.version().feature()!=25)
            throw new IllegalArgumentException("exact runtime and listener required");
        System.err.println("REDO_QA_JAVA_PHASE arguments-verified");
        String outcome=requireLoopbackNotConnected(port);
        System.err.println(outcome);
        String target=switch(args[0]){
            case "link" -> "org.tsugi.reader.redo.qa.PackageLinkage";
            case "inventory" -> "org.tsugi.reader.redo.InventoryGate";
            case "session" -> "DetachedOfflineSessionMain";
            default -> throw new IllegalArgumentException("probe mode");
        };
        System.err.println("REDO_QA_JAVA_PHASE target-dispatch");
        Class.forName(target).getMethod("main",String[].class).invoke(null,(Object)new String[0]);
    }

    static String requireLoopbackNotConnected(int port) throws Exception {
        InetAddress loopback=InetAddress.getByAddress(new byte[]{127,0,0,1});
        InetSocketAddress endpoint=new InetSocketAddress(loopback,port);
        try(Socket socket=new Socket(Proxy.NO_PROXY)) {
            long started=System.nanoTime();
            try {
                socket.connect(endpoint,1000);
            } catch(SocketException e) {
                long elapsed=System.nanoTime()-started;
                // The exact permission witness is unchanged. Timeout is
                // separately labelled and never called permission denial;
                // the parent must independently prove the same live exclusive
                // listener before/after, no accepted child connection, and job reap.
                if (Objects.equals(e.getMessage(),"Permission denied: connect") ||
                    Objects.equals(e.getMessage(),"Permission denied")) return "REDO_QA_LOOPBACK_DENIED";
                if (exactBoundedTimeout(e,elapsed)) return "REDO_QA_LOOPBACK_BOUNDED_TIMEOUT";
                // Fixed diagnostic classes only: these are NOT accepted denial witnesses.
                String diagnostic=switch(Objects.toString(e.getMessage(),"")){
                    case "Permission denied: getsockopt" -> "permission-getsockopt";
                    case "Permission denied: select" -> "permission-select";
                    case "Permission denied: no further information" -> "permission-no-detail";
                    case "Permission denied: socket" -> "permission-socket";
                    default -> "socket-other";
                };
                System.err.println("REDO_QA_JAVA_FAILURE "+diagnostic);
                System.err.println(wsaObservation(e,endpoint));
                throw new IllegalStateException("loopback denial category not verified");
            }
            throw new IllegalStateException("loopback unexpectedly succeeded");
        }
    }
    // Exact pinned Windows JDK socket timeout mapping from actual hosted run.
    // Generic Java timeout/refused/unreachable, wrong operation/stack,
    // or an out-of-window observation cannot satisfy this predicate.
    static boolean exactBoundedTimeout(SocketException e,long elapsedNanos) {
        if(e.getClass()!=ConnectException.class ||
          !Objects.equals(e.getMessage(),"Connection timed out: getsockopt") ||
          elapsedNanos<=0 || elapsedNanos>2_000_000_000L) return false;
        boolean poll=false,timed=false,connect=false;
        for(StackTraceElement frame:e.getStackTrace()){
            if(frame.getClassName().equals("sun.nio.ch.Net") && frame.getMethodName().equals("pollConnect") && frame.isNativeMethod()) poll=true;
            if(frame.getClassName().equals("sun.nio.ch.NioSocketImpl")){
                if(poll&&frame.getMethodName().equals("timedFinishConnect"))timed=true;
                if(timed&&frame.getMethodName().equals("connect"))connect=true;
            }
        }
        return poll&&timed&&connect;
    }

    // Diagnostic only. OpenJDK 25 NET_ThrowNew maps these exact Windows
    // Winsock codes to English messages, with an exact operation suffix.
    // Exceptions.ioException may add ": " + the exact attempted endpoint.
    // Never use this observation as a denial witness or copy error text/address.
    static String wsaObservation(SocketException e, InetSocketAddress endpoint) {
        final String[][] codes={
          {"10013","Permission denied"},{"10048","Address already in use"},
          {"10049","Cannot assign requested address"},{"10047","Address family not supported by protocol family"},
          {"10037","Operation already in progress"},{"10053","Software caused connection abort"},
          {"10061","Connection refused"},{"10054","Connection reset by peer"},
          {"10039","Destination address required"},{"10014","Bad address"},
          {"10064","Host is down"},{"10065","No route to host"},
          {"10036","Operation now in progress"},{"10004","Interrupted function call"},
          {"10022","Invalid argument"},{"10056","Socket is already connected"},
          {"10024","Too many open files"},{"10040","The message is larger than the maximum supported by the underlying transport"},
          {"10050","Network is down"},{"10052","Network dropped connection on reset"},
          {"10051","Network is unreachable"},{"10055","No buffer space available (maximum connections reached?)"},
          {"10042","Bad protocol option"},{"10057","Socket is not connected"},
          {"10038","Socket operation on nonsocket"},{"10045","Operation not supported"},
          {"10046","Protocol family not supported"},{"10067","Too many processes"},
          {"10043","Protocol not supported"},{"10041","Protocol wrong type for socket"},
          {"10058","Cannot send after socket shutdown"},{"10044","Socket type not supported"},
          {"10060","Connection timed out"},{"10109","Class type not found"},
          {"10035","Resource temporarily unavailable"},{"11001","Host not found"},
          {"8","Insufficient memory available"},{"10093","Successful WSAStartup not yet performed"},
          {"11004","Valid name, no data record of requested type"},{"11003","This is a nonrecoverable error"},
          {"10091","Network subsystem is unavailable"},{"11002","Nonauthoritative host not found"},
          {"10092","Winsock.dll version out of range"},{"10101","Graceful shutdown in progress"},
          {"995","Overlapped operation aborted"}
        };
        final String[][] ops={{"connect","connect"},{"getsockopt","getsockopt"},{"select","select"},
          {"socket","socket"},{"setsocketopt","setsocketopt"},{"setsockopt","setsockopt"},
          {"ioctlsocket","ioctlsocket"},{"bind","bind"},{"getsockname","getsockname"},
          {"getpeername","getpeername"},{"no further information","no-detail"},
          {"listen","listen"},{"accept","accept"},{"poll","poll"},{"shutdown","shutdown"},
          {"send","send"},{"recv","recv"},{"fastLoopback","fast-loopback"}};
        String message=Objects.toString(e.getMessage(),"");
        String shape="plain";
        String suffix=": "+endpoint;
        if(message.endsWith(suffix)){
            message=message.substring(0,message.length()-suffix.length());
            shape="exact-endpoint";
        }
        String source="unknown",operation="unknown";int code=0;
        outer: for(String[] row:codes){
            if(message.equals(row[1])){source="mapped";code=Integer.parseInt(row[0]);operation="bare";break;}
            for(String[] op:ops){
                if(message.equals(row[1]+": "+op[0])){
                    source="mapped";code=Integer.parseInt(row[0]);operation=op[1];break outer;
                }
            }
        }
        if(source.equals("unknown")){
            final String prefix="Unrecognized Windows Sockets error: ";
            if(message.startsWith(prefix)){
                for(String[] op:ops){
                    String ending=": "+op[0];
                    if(!message.endsWith(ending)||message.length()<=prefix.length()+ending.length())continue;
                    String digits=message.substring(prefix.length(),message.length()-ending.length());
                    if(digits.matches("[0-9]{1,5}")){
                        int number=Integer.parseInt(digits);
                        if(number>0&&number<=65535){source="unrecognized";code=number;operation=op[1];}
                    }
                    break;
                }
            }
        }
        String type=e.getClass()==SocketException.class?"socket":
            e.getClass()==ConnectException.class?"connect":
            e.getClass()==BindException.class?"bind":
            e.getClass()==NoRouteToHostException.class?"no-route":"other";
        String stack="other";
        for(StackTraceElement frame:e.getStackTrace()){
            if(!frame.getClassName().equals("sun.nio.ch.Net"))continue;
            stack=switch(frame.getMethodName()){
                case "connect0","connect" -> "connect";
                case "pollConnect","pollConnectNow" -> "poll-connect";
                case "socket0","socket" -> "socket";
                default -> "other";
            };
            if(!stack.equals("other"))break;
        }
        return "REDO_QA_WSA_OBSERVATION source="+source+" code="+code+" op="+operation+
            " shape="+shape+" type="+type+" stack="+stack;
    }

}
