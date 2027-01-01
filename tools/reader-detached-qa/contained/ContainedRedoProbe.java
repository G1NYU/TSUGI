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
        requireLoopbackDenied(port);
        System.err.println("REDO_QA_LOOPBACK_DENIED");
        String target=switch(args[0]){
            case "link" -> "org.tsugi.reader.redo.qa.PackageLinkage";
            case "inventory" -> "org.tsugi.reader.redo.InventoryGate";
            case "session" -> "DetachedOfflineSessionMain";
            default -> throw new IllegalArgumentException("probe mode");
        };
        System.err.println("REDO_QA_JAVA_PHASE target-dispatch");
        Class.forName(target).getMethod("main",String[].class).invoke(null,(Object)new String[0]);
    }

    static void requireLoopbackDenied(int port) throws Exception {
        InetAddress loopback=InetAddress.getByAddress(new byte[]{127,0,0,1});
        try(Socket socket=new Socket()) {
            try {
                socket.connect(new InetSocketAddress(loopback,port),1000);
            } catch(SocketException e) {
                // Refused, timeout, DNS, closed listener or other generic I/O
                // failure must not be reclassified as permission denial.
                if (Objects.equals(e.getMessage(),"Permission denied: connect") ||
                    Objects.equals(e.getMessage(),"Permission denied")) return;
                // Fixed diagnostic classes only: these are NOT accepted denial witnesses.
                String diagnostic=switch(Objects.toString(e.getMessage(),"")){
                    case "Permission denied: getsockopt" -> "permission-getsockopt";
                    case "Permission denied: select" -> "permission-select";
                    case "Permission denied: no further information" -> "permission-no-detail";
                    case "Permission denied: socket" -> "permission-socket";
                    default -> "socket-other";
                };
                System.err.println("REDO_QA_JAVA_FAILURE "+diagnostic);
                throw new IllegalStateException("loopback denial category not verified");
            }
            throw new IllegalStateException("loopback unexpectedly succeeded");
        }
    }
}
