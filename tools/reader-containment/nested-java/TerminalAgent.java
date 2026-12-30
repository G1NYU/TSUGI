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
                    if(model.methods().stream().filter(match).count()!=1||model.methods().stream().filter(matchCall).count()!=1)fail();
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
                    byte[] changed=cf.transformClass(model,ClassTransform.transformingMethodBodies(match,code)
                        .andThen(ClassTransform.transformingMethodBodies(matchCall,callCode)));
                    if(returns.get()!=1)fail();
                    return changed;
                } catch(Throwable e){fail();return null;}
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
