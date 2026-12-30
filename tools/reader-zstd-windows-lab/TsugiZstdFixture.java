import com.squareup.zstd.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.Arrays;
import java.util.HexFormat;

public final class TsugiZstdFixture {
  static void require(boolean value,String what) {
    if(!value)throw new AssertionError(what);
  }
  static Class<?> exact(String name,Path location) throws Exception {
    ClassLoader cl=ClassLoader.getSystemClassLoader();
    Class<?> c=Class.forName(name,false,cl);
    require(c.getClassLoader()==cl && Path.of(c.getProtectionDomain().getCodeSource().getLocation().toURI()).toAbsolutePath().normalize().equals(location),"exact class origin");
    return c;
  }
  static byte[] decompress(byte[] input,int expectedLength) throws Exception {
    byte[] output=new byte[expectedLength+32];
    try(ZstdDecompressor d=Zstd.zstdDecompressor()) {
      long result=d.decompressStream(output,output.length,0,input,input.length,0);
      require(result==0 && d.inputBytesProcessed==input.length && d.outputBytesProcessed==expectedLength,"exact decompression result/size");
      return Arrays.copyOf(output,d.outputBytesProcessed);
    }
  }
  static void denyWrite(Path path,boolean create) throws Exception {
    boolean opened=false;
    try(var channel=Files.newByteChannel(path,create?new OpenOption[]{StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE}:new OpenOption[]{StandardOpenOption.WRITE})) {
      opened=true;
    } catch(AccessDeniedException denied) {
      require(!opened,"stage open actually succeeded");return;
    } catch(FileSystemException denied) {
      require(!opened&&!Files.isWritable(path),"stage writable despite share refusal");return;
    }
    throw new AssertionError("stage write unexpectedly permitted");
  }
  public static void main(String[] args) throws Exception {
    require(args.length==1 && ("normal".equals(args[0])||"tampered".equals(args[0])),"fixed authored mode");
    Path classes=Path.of(TsugiZstdFixture.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toAbsolutePath().normalize();
    Path root=classes.getParent();
    Path runtime=root.resolve("libs/zstd-kmp-jvm-0.4.0.jar");
    exact("com.squareup.zstd.Zstd__JvmZstdKt",classes);
    exact("com.squareup.zstd.Zstd",runtime);
    exact("com.squareup.zstd.JniZstdKt",runtime);
    exact("com.squareup.zstd.JniZstdCompressor",runtime);
    exact("com.squareup.zstd.JniZstdDecompressor",runtime);
    exact("kotlin.jvm.internal.Intrinsics",root.resolve("libs/kotlin-stdlib-2.2.20.jar"));
    denyWrite(root.resolve("native/zstd-kmp.dll"),false);
    denyWrite(root.resolve("native/refused.tmp"),true);
    require(!Files.exists(root.resolve("native/refused.tmp")),"unowned stage file");
    if("tampered".equals(args[0])) {
      boolean refused=false;
      try(ZstdCompressor c=Zstd.zstdCompressor()) { throw new AssertionError("tampered native accepted"); }
      catch(ExceptionInInitializerError e) {
        for(Throwable t=e;t!=null;t=t.getCause())
          if(t instanceof SecurityException s && "fixed native identity mismatch".equals(s.getMessage())) refused=true;
      }
      require(refused,"tampered native identity did not refuse");
      System.err.println("ZSTD_WINDOWS_TAMPER_REFUSED_PRE_LOAD");
    } else {
      byte[] raw="TSUGI original authored genre metadata only.".repeat(80).getBytes(StandardCharsets.UTF_8);
      byte[] frame;
      try(ZstdCompressor c=Zstd.zstdCompressor()) {
        byte[] out=new byte[8192];
        long result=c.compressStream2(out,out.length,0,raw,raw.length,0,2);
        require(result==0 && c.inputBytesProcessed==raw.length && c.outputBytesProcessed>4,"compress result");
        frame=Arrays.copyOf(out,c.outputBytesProcessed);
      }
      require(Arrays.equals(Arrays.copyOf(frame,4),HexFormat.of().parseHex("28b52ffd")),"zstd magic");
      require(Arrays.equals(raw,decompress(frame,raw.length)),"exact codec roundtrip");
      // Independent standard single-segment Zstd frame with a final raw block.
      byte[] known="TSUGI codec probe".getBytes(StandardCharsets.UTF_8);
      byte[] vector=new byte[9+known.length];
      System.arraycopy(HexFormat.of().parseHex("28b52ffd20"),0,vector,0,5);
      vector[5]=(byte)known.length;
      int block=1+(known.length<<3);vector[6]=(byte)block;vector[7]=(byte)(block>>8);vector[8]=(byte)(block>>16);
      System.arraycopy(known,0,vector,9,known.length);
      require(Arrays.equals(known,decompress(vector,known.length)),"independent zstd raw vector");
      Path cache=root.resolve("data/filters.zst");
      if(Files.exists(cache,LinkOption.NOFOLLOW_LINKS)) {
        require(Files.isRegularFile(cache,LinkOption.NOFOLLOW_LINKS)&&!Files.isSymbolicLink(cache),"cache regular");
        require(Arrays.equals(raw,decompress(Files.readAllBytes(cache),raw.length)),"compressed cache reopen");
        System.err.println("ZSTD_WINDOWS_CACHE_REOPEN_OK");
      } else {
        Files.write(cache,frame,StandardOpenOption.CREATE_NEW);
        require(Arrays.equals(frame,Files.readAllBytes(cache)),"private cache exact bytes");
        System.err.println("ZSTD_WINDOWS_CACHE_SAVE_OK");
      }
      System.err.println("ZSTD_WINDOWS_CODEC_ROUNDTRIP_OK");
    }
    System.err.flush();
    // Existing exact authored binary inventory protocol, not a publisher extension.
    TsugiPipeFixture.main(new String[]{"normal"});
  }
}
