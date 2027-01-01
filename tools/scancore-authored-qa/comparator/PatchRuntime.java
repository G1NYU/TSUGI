package com.tsugi.fixture.broker;
import org.objectweb.asm.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.zip.ZipFile;
import java.util.Map;
import java.util.HashMap;
/** Private exact publisher bytecode seam experiment, no runtime source vendoring. */
public final class PatchRuntime implements Opcodes {
    private static String sha(byte[] b)throws Exception{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));}
    private static byte[] read(Path jar,String entry,String expect)throws Exception{try(ZipFile z=new ZipFile(jar.toFile())){byte[] b=z.getInputStream(z.getEntry(entry)).readAllBytes();if(!sha(b).equals(expect))throw new IllegalStateException("upstream class pin");return b;}}
    private static void write(Path dest,String n,byte[] b)throws Exception{Path p=dest.resolve(n);Files.createDirectories(p.getParent());Files.write(p,b,StandardOpenOption.CREATE_NEW);}
    private static final String PASS="com/tsugi/fixture/broker/BrokerPass",TERM="com/tsugi/fixture/broker/BrokerTerminal";
    public static void main(String[] args)throws Exception {
        Path lib=Path.of(args[0]),out=Path.of(args[1]);
        String call="okhttp3/internal/connection/RealCall.class",main="com/mediumdev/scancore/host/desktop/MainKt.class",ext="com/mediumdev/scancore/host/ExtensionHost.class";
        Map<String,Integer> seen=new HashMap<>();
        var r=new ClassReader(read(lib.resolve("okhttp-jvm-5.5.0.jar"),call,"8e072744d9c2ae4193d987dcd0eb9975deb951823df9a9a160565e1f995c250a"));var w=new ClassWriter(r,ClassWriter.COMPUTE_MAXS);
        r.accept(new ClassVisitor(ASM9,w){@Override public MethodVisitor visitMethod(int a,String n,String d,String s,String[] e){MethodVisitor mv=super.visitMethod(a,n,d,s,e);if(!n.equals("getResponseWithInterceptorChain$okhttp")||!d.equals("()Lokhttp3/Response;"))return mv;return new MethodVisitor(ASM9,mv){
            private boolean bypass(String type){return type.equals("okhttp3/internal/http/RetryAndFollowUpInterceptor")||type.equals("okhttp3/internal/http/BridgeInterceptor")||type.equals("okhttp3/internal/cache/CacheInterceptor");}
            @Override public void visitTypeInsn(int opcode,String type){if(opcode==NEW&&bypass(type)){seen.merge("new:"+type,1,Integer::sum);super.visitTypeInsn(opcode,PASS);}else super.visitTypeInsn(opcode,type);}
            @Override public void visitMethodInsn(int opcode,String owner,String name,String desc,boolean itf){if(opcode==INVOKESPECIAL&&name.equals("<init>")&&desc.equals("()V")&&bypass(owner)){seen.merge("ctor:"+owner,1,Integer::sum);super.visitMethodInsn(opcode,PASS,name,desc,false);}else super.visitMethodInsn(opcode,owner,name,desc,itf);}
            @Override public void visitFieldInsn(int opcode,String owner,String name,String desc){if(opcode==GETSTATIC&&name.equals("INSTANCE")&&owner.equals("okhttp3/internal/connection/ConnectInterceptor")){seen.merge("connect",1,Integer::sum);super.visitFieldInsn(opcode,PASS,name,"L"+PASS+";");}else if(opcode==GETSTATIC&&name.equals("INSTANCE")&&owner.equals("okhttp3/internal/http/CallServerInterceptor")){seen.merge("terminal",1,Integer::sum);super.visitFieldInsn(opcode,TERM,name,"L"+TERM+";");}else super.visitFieldInsn(opcode,owner,name,desc);}
        };}},0);
        if(seen.size()!=8||seen.values().stream().anyMatch(x->x!=1))throw new IllegalStateException("chain shape changed "+seen);write(out,call,w.toByteArray());
        r=new ClassReader(read(lib.resolve("desktop.jar"),main,"d67fb8c7f550d8be699a68c08c909ff973344a793a3635844bae1fb40e462509"));w=new ClassWriter(r,ClassWriter.COMPUTE_MAXS);int[] bound={0};
        r.accept(new ClassVisitor(ASM9,w){@Override public MethodVisitor visitMethod(int a,String n,String d,String s,String[] e){MethodVisitor mv=super.visitMethod(a,n,d,s,e);if(!n.equals("serverFor")||!d.equals("(Ljava/io/File;Ljava/util/Map;)Lkotlin/Pair;"))return mv;return new MethodVisitor(ASM9,mv){@Override public void visitInsn(int op){if(op==ARETURN){bound[0]++;super.visitVarInsn(ALOAD,5);super.visitMethodInsn(INVOKESTATIC,TERM,"bind","(Lcom/mediumdev/scancore/host/RpcServer;)V",false);}super.visitInsn(op);}};}},0);
        if(bound[0]!=1)throw new IllegalStateException("server binding shape");write(out,main,w.toByteArray());
        r=new ClassReader(read(lib.resolve("core.jar"),ext,"68444264c18898e39a8d43eb0d5467db94607dc1c6bfa9b69587c2519d46f182"));w=new ClassWriter(r,ClassWriter.COMPUTE_MAXS);int[] warm={0};
        r.accept(new ClassVisitor(ASM9,w){@Override public MethodVisitor visitMethod(int a,String n,String d,String s,String[] e){if(n.equals("warmUp")&&d.equals("(Ljava/lang/Object;Lkotlin/coroutines/Continuation;)Ljava/lang/Object;")){warm[0]++;MethodVisitor m=super.visitMethod(a,n,d,s,e);m.visitCode();m.visitFieldInsn(GETSTATIC,"kotlin/Unit","INSTANCE","Lkotlin/Unit;");m.visitInsn(ARETURN);m.visitMaxs(1,3);m.visitEnd();return null;}return super.visitMethod(a,n,d,s,e);}},0);
        if(warm[0]!=1)throw new IllegalStateException("warmup shape");write(out,ext,w.toByteArray());
        System.out.println("EXACT_PRIVATE_TERMINAL_PATCH "+seen+" bind=1 disabledWarmup=1");
    }
}
