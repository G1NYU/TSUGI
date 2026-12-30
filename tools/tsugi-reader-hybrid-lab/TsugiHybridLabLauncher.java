/** Synthetic test bootstrap only. No upstream code runs before native Job attachment. */
public final class TsugiHybridLabLauncher {
  public static void main(String[] args) throws Exception {
    if(args.length!=0 || System.in.read()!=1) System.exit(2);
    Class<?> host=Class.forName("mango.host.MainKt");
    host.getMethod("main",String[].class).invoke(null,(Object)new String[0]);
  }
}
