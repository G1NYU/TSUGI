// QA only: deny Java networking before invoking the existing metadata gate.
// The execution sandbox independently restricts network. Not production containment.
import java.security.Permission;
@SuppressWarnings("removal")
public final class NoNetworkProbe {
  public static void main(String[] args) throws Exception {
    if(args.length!=1) throw new IllegalArgumentException("probe mode");
    System.setSecurityManager(new SecurityManager() {
      @Override public void checkPermission(Permission p) {
        if(p instanceof RuntimePermission && p.getName().equals("setSecurityManager"))
          throw new SecurityException("No security-manager change");
      }
      @Override public void checkConnect(String host,int port){throw new SecurityException("No network");}
      @Override public void checkConnect(String host,int port,Object context){throw new SecurityException("No network");}
      @Override public void checkListen(int port){throw new SecurityException("No network");}
      @Override public void checkAccept(String host,int port){throw new SecurityException("No network");}
      @Override public void checkMulticast(java.net.InetAddress address){throw new SecurityException("No network");}
      @Override public void checkExec(String cmd){throw new SecurityException("No child process");}
    });
    String name=switch(args[0]){
      case "link" -> "org.tsugi.reader.redo.qa.PackageLinkage";
      case "inventory" -> "org.tsugi.reader.redo.InventoryGate";
      case "session" -> "DetachedOfflineSessionMain";
      default -> throw new IllegalArgumentException("probe mode");
    };
    Class.forName(name).getMethod("main",String[].class).invoke(null,(Object)new String[0]);
  }
}
