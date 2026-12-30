package lab;
import java.lang.classfile.*;
import java.lang.constant.*;
import java.lang.instrument.*;
import java.security.*;
import java.util.HexFormat;
import java.util.concurrent.atomic.AtomicInteger;
import java.nio.file.Path;

public final class TerminalAgent {
    private static final String TARGET="okhttp3/OkHttpClient";
    private static final String SHA="ba7949f4655214d706791a12e0061c231250d43174781ac8e727f5c46435f999";
    private static final String CTOR="(Lokhttp3/OkHttpClient$Builder;)V";
    private static final String CALL="(Lokhttp3/Request;)Lokhttp3/Call;";
    private static final AtomicInteger transformed=new AtomicInteger();
    public static void premain(String args, Instrumentation inst) {
        if(args!=null && !args.isEmpty()) fail();
        for(Class<?> c:inst.getAllLoadedClasses()) if(c.getName().equals("okhttp3.OkHttpClient"))fail();
        inst.addTransformer(new ClassFileTransformer(){
            @Override public byte[] transform(ClassLoader loader, String name, Class<?> redef, ProtectionDomain domain, byte[] raw) {
                if(!TARGET.equals(name))return null;
                try {
                    if(loader!=ClassLoader.getSystemClassLoader()||redef!=null||transformed.incrementAndGet()!=1||
                        !HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(raw)).equals(SHA)||
                        !Path.of(domain.getCodeSource().getLocation().toURI()).toAbsolutePath().normalize().equals(expectedRuntime())) fail();
                    var cf=ClassFile.of();
                    var model=cf.parse(raw);
                    java.util.function.Predicate<MethodModel> match=m->m.methodName().equalsString("<init>")&&m.methodType().equalsString(CTOR);
                    java.util.function.Predicate<MethodModel> matchCall=m->m.methodName().equalsString("newCall")&&m.methodType().equalsString(CALL);
                    long constructors=model.methods().stream().filter(match).count(),calls=model.methods().stream().filter(matchCall).count();
                    if(constructors!=1||calls!=1){System.err.println("TERMINAL_METHOD_COUNTS ctor="+constructors+" newCall="+calls);fail();}
                    var code=new CodeTransform(){
                        @Override public void atStart(CodeBuilder b){
                            // Only touch initialized Builder argument, not uninitialized this.
                            b.aload(1).invokestatic(ClassDesc.of("lab.TerminalHook"),"append",
                                MethodTypeDesc.ofDescriptor(CTOR));
                        }
                        @Override public void accept(CodeBuilder b,CodeElement e){b.with(e);}
                    };
                    var returns=new AtomicInteger();
                    var callCode=new CodeTransform(){
                        @Override public void accept(CodeBuilder b,CodeElement e){
                            if(e instanceof Instruction ins&&ins.opcode()==Opcode.ARETURN){
                                returns.incrementAndGet();
                                // Bind this exact freshly created Call, not a mutable Request tag.
                                b.dup().invokestatic(ClassDesc.of("lab.TerminalHook"),"bind",
                                    MethodTypeDesc.ofDescriptor("(Lokhttp3/Call;)V"));
                            }
                            b.with(e);
                        }
                    };
                    // A single direct class pass: chained class transforms do not expose
                    // unchanged MethodModel elements in the way this lifted hook needs.
                    ClassTransform both=(builder,element)->{
                        if(element instanceof MethodModel m&&match.test(m))
                            builder.transformMethod(m,MethodTransform.transformingCode(code));
                        else if(element instanceof MethodModel m&&matchCall.test(m))
                            builder.transformMethod(m,MethodTransform.transformingCode(callCode));
                        else builder.with(element);
                    };
                    byte[] changed=cf.transformClass(model,both);
                    if(returns.get()!=1){System.err.println("TERMINAL_RETURN_COUNT "+returns.get());fail();}
                    return changed;
                 } catch(Throwable e){
                    String message=String.valueOf(e.getMessage()).replaceAll("[\\r\\n\\p{Cntrl}]"," ");
                    System.err.println("TERMINAL_TRANSFORM_ERROR "+e.getClass().getName()+" "+message.substring(0,Math.min(256,message.length())));
                    for(var frame:java.util.Arrays.stream(e.getStackTrace()).limit(4).toList())System.err.println(frame.getClassName()+"."+frame.getMethodName()+":"+frame.getLineNumber());
                    fail();return null;
                }
            }
        },false);
    }
    // Native parent pins exact absolute paths, ordinary ancestry, immutable files
    // and inventory. No path supplied by host, user or environment.
    private static Path expectedRuntime() throws Exception {
        Path agent=Path.of(TerminalAgent.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toAbsolutePath().normalize();
        if(!agent.getFileName().toString().equals("agent.jar")||!agent.getParent().getFileName().toString().equals("host"))fail();
        return agent.getParent().resolve("runtime.jar");
    }
    public static void verify(){if(transformed.get()!=1)fail();}
    static void fail(){System.err.println("TERMINAL_AGENT_REFUSED");Runtime.getRuntime().halt(70);}
}
