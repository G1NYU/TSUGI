
import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.*;

public final class TsugiSharedRuntimeProbe {
    @FunctionalInterface interface Operation { void run() throws IOException; }
    static void denied(String label, Operation operation) throws Exception {
        try { operation.run(); }
        catch (AccessDeniedException e) { System.out.println("DENIED " + label); return; }
        catch (FileSystemException e) {
            // Held immutable handles also deny write/delete sharing. Never
            // count a missing path or arbitrary I/O failure as permission denial.
            String reason=e.getReason();
            boolean held=label.equals("runtime-write")||label.equals("runtime-delete")||
                label.equals("runtime-rename")||label.equals("own-jar-write")||label.equals("peer-jar-write")||label.equals("peer-jar-delete");
            if(held&&"The process cannot access the file because it is being used by another process".equals(reason)){
                System.out.println("DENIED "+label);return;
            }
            if(label.equals("runtime-write-owner")&&"A required privilege is not held by the client".equals(reason)){
                System.out.println("DENIED "+label);return;
            }
            throw e;
        }
        throw new AssertionError("Unexpected access: " + label);
    }
    static void read(Path path) throws IOException {
        try (var input=Files.newInputStream(path)) {
            if (input.read()<0) throw new IOException("Empty probe object");
        }
    }
    public static void main(String[] args) throws Exception {
        if(args.length!=6) throw new IllegalArgumentException("probe inputs");
        Path runtime=Path.of(args[0]), own=Path.of(args[1]), data=Path.of(args[2]);
        Path peerJar=Path.of(args[3]), peerData=Path.of(args[4]), nativeSecret=Path.of(args[5]);
        Path manifest=runtime.resolve("manifest.json");
        read(manifest);read(own);
        // Actual JVM has loaded from shared runtime; also resolve the actual
        // source-built host class without running its initializer.
        var host=Class.forName("mango.host.MainKt",false,TsugiSharedRuntimeProbe.class.getClassLoader());
        Path origin=Path.of(host.getProtectionDomain().getCodeSource().getLocation().toURI()).toAbsolutePath().normalize();
        // Native already holds exact canonical no-reparse origin FileId and
        // hash. Java realpath requires unrelated traversal rights in AC;
        // compare exact manifest-owned CodeSource, then actually read it.
        if(!origin.equals(runtime.resolve("host/000-compat-1.0.jar").toAbsolutePath().normalize())) throw new AssertionError("Wrong host code source");
        read(origin);
        Path file=data.resolve("probe-write");Files.writeString(file,"authored",StandardOpenOption.CREATE_NEW);
        if(!Files.readString(file).equals("authored")) throw new AssertionError("Own data readback");
        Files.delete(file);
        denied("runtime-create",()->Files.writeString(runtime.resolve("probe-no-create"),"x",StandardOpenOption.CREATE_NEW));
        denied("runtime-write",()->Files.newOutputStream(manifest,StandardOpenOption.WRITE).close());
        denied("runtime-delete",()->Files.delete(manifest));
        denied("runtime-rename",()->Files.move(manifest,runtime.resolve("other-manifest")));
        var acl=Files.getFileAttributeView(manifest,AclFileAttributeView.class);
        denied("runtime-write-dac",()->acl.setAcl(acl.getAcl()));
        denied("runtime-write-owner",()->acl.setOwner(acl.getOwner()));
        denied("own-jar-write",()->Files.newOutputStream(own,StandardOpenOption.WRITE).close());
        denied("peer-jar-read",()->read(peerJar));
        denied("peer-jar-write",()->Files.newOutputStream(peerJar,StandardOpenOption.WRITE).close());
        denied("peer-jar-delete",()->Files.delete(peerJar));
        denied("peer-data-read",()->read(peerData.resolve("peer-sentinel")));
        denied("peer-data-write",()->Files.writeString(peerData.resolve("peer-sentinel"),"bad",StandardOpenOption.WRITE));
        denied("peer-data-delete",()->Files.delete(peerData.resolve("peer-sentinel")));
        denied("peer-data-create",()->Files.writeString(peerData.resolve("probe-no-create"),"x",StandardOpenOption.CREATE_NEW));
        denied("native-private-read",()->read(nativeSecret));
        System.out.println("SHARED_RUNTIME_SOURCE_BOUNDARY_GREEN");
    }
}
