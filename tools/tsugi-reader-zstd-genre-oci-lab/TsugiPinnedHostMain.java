import java.lang.reflect.InvocationTargetException;
import java.nio.file.Path;
public final class TsugiPinnedHostMain {
  private static Class<?> exact(String name, Path location) throws Exception {
    ClassLoader cl = ClassLoader.getSystemClassLoader();
    Class<?> type = Class.forName(name, false, cl);
    if (type.getClassLoader() != cl ||
        !Path.of(type.getProtectionDomain().getCodeSource().getLocation().toURI()).toRealPath().equals(location)) {
      throw new SecurityException("unexpected host class origin: "+name);
    }
    return type;
  }
  public static void main(String[] args) throws Exception {
    Path overlay=Path.of("/opt/fixture/loader");
    Path runtime=Path.of("/opt/fixture/host/runtime.jar");
    Class<?> loader=exact("com.squareup.zstd.Zstd__JvmZstdKt", overlay);
    exact("com.squareup.zstd.Zstd",runtime);
    exact("com.squareup.zstd.JniZstdKt",runtime);
    exact("com.squareup.zstd.JniZstdCompressor",runtime);
    exact("com.squareup.zstd.JniZstdDecompressor",runtime);
    if (args.length==1 && "--native-refusal-probe".equals(args[0])) {
      var method=loader.getDeclaredMethod("loadNativeLibrary");
      method.setAccessible(true);
      try { method.invoke(null); }
      catch (InvocationTargetException e) {
        if (e.getCause() instanceof SecurityException s && "fixed native identity mismatch".equals(s.getMessage())) {
          System.out.println("PINNED_ZSTD_TAMPER_REFUSED_PRE_LOAD");
          return;
        }
        throw e;
      }
      throw new AssertionError("tampered native library did not refuse");
    }
    if (args.length!=0) throw new SecurityException("unknown fixed bootstrap mode");
    System.out.println("PINNED_ZSTD_PARENT_CLASS_ORIGIN_OK");
    exact("mango.host.MainKt",Path.of("/opt/fixture/host/mango-host.jar")).getMethod("main",String[].class).invoke(null,(Object)args);
  }
}
