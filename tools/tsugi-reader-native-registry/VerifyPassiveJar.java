import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.jar.*;
import java.util.zip.ZipFile;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.*;

/** Native passive whole-JAR verifier. No publisher classloader or execution. */
public final class VerifyPassiveJar {
  static final long FILE_LIMIT=32L<<20, EXPANDED_LIMIT=64L<<20;
  static final String A="http://schemas.android.com/apk/res/android";
  static void require(boolean ok,String message) {
    if(!ok)throw new SecurityException(message);
  }
  static String hex(byte[] b)throws Exception {
    return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));
  }
  static String digest(Path p)throws Exception{
    require(Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS)&&Files.size(p)>0&&Files.size(p)<=FILE_LIMIT,"file size");
    return hex(Files.readAllBytes(p));
  }
  static boolean path(String n){
    if(n.length()>512||n.startsWith("/")||n.contains("\\")||n.contains(":"))return false;
    String[] parts=n.endsWith("/")?n.substring(0,n.length()-1).split("/",-1):n.split("/",-1);
    return Arrays.stream(parts).allMatch(p->!p.isEmpty()&&!p.equals(".")&&!p.equals("..")&&p.matches("[A-Za-z0-9_.$+@()\\-]+"));
  }
  static String entrypoint(byte[] xml,String pkg,String code,String version,String lib)throws Exception{
    require(xml!=null&&xml.length<=65536,"Android manifest limit");
    var f=DocumentBuilderFactory.newInstance();f.setNamespaceAware(true);
    f.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING,true);
    f.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);
    f.setFeature("http://xml.org/sax/features/external-general-entities",false);
    f.setFeature("http://xml.org/sax/features/external-parameter-entities",false);
    f.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD,"");f.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA,"");
    f.setXIncludeAware(false);f.setExpandEntityReferences(false);
    var root=f.newDocumentBuilder().parse(new ByteArrayInputStream(xml)).getDocumentElement();
    require(root.getTagName().equals("manifest")&&root.getAttribute("package").equals(pkg)
      &&root.getAttributeNS(A,"versionCode").equals(code)&&root.getAttributeNS(A,"versionName").equals(version),"manifest identity");
    var apps=root.getElementsByTagName("application");
    require(apps.getLength()==1&&apps.item(0).getParentNode()==root,"manifest application");
    var metadata=((Element)apps.item(0)).getElementsByTagName("meta-data");var fields=new HashMap<String,String>();
    for(int i=0;i<metadata.getLength();i++){
      var e=(Element)metadata.item(i);
      require(e.getParentNode()==apps.item(0)&&fields.putIfAbsent(e.getAttributeNS(A,"name"),e.getAttributeNS(A,"value"))==null,"manifest metadata");
    }
    require(lib.equals(fields.get("tachiyomix.extensionLib")),"manifest ABI");
    var clazz=fields.get("tachiyomi.extension.class");
    require(clazz!=null&&clazz.matches("[A-Za-z_$][A-Za-z0-9_$]*(\\.[A-Za-z_$][A-Za-z0-9_$]*)+"),"manifest class");
    return clazz;
  }

  // JarFile may parse signing metadata before ordinary entry verification.
  // Bound the exact standard manifest and signature metadata first, without
  // enabling signature parsing or loading any publisher code.
  static void preflight(Path jar)throws Exception{
    final long META_LIMIT=2L<<20;
    var seen=new HashSet<String>();long declared=0;boolean manifest=false;int count=0;
    try(ZipFile zip=new ZipFile(jar.toFile())){
      for(var entries=zip.entries();entries.hasMoreElements();){
        var entry=entries.nextElement();String name=entry.getName();
        require(++count<=4096&&path(name)&&seen.add(name),"archive preflight path");
        if(entry.isDirectory())continue;
        long size=entry.getSize();
        require(size>=0&&size<=FILE_LIMIT,"archive declared entry size");
        declared+=size;require(declared<=EXPANDED_LIMIT,"archive declared total size");
        String upper=name.toUpperCase(Locale.ROOT);
        boolean mf=upper.equals("META-INF/MANIFEST.MF");
        boolean signature=upper.startsWith("META-INF/")&&
          (upper.endsWith(".SF")||upper.endsWith(".RSA")||upper.endsWith(".DSA")||upper.endsWith(".EC")||upper.startsWith("META-INF/SIG-"));
        if(!mf&&!signature)continue;
        require(mf?name.equals("META-INF/MANIFEST.MF"):
          name.matches("META-INF/[A-Z0-9_-]{1,8}\\.(SF|RSA|DSA|EC)"),"unsupported signing metadata name");
        require(size>0&&size<=META_LIMIT,"signing metadata size");
        long actual=0;
        try(var stream=zip.getInputStream(entry)){
          byte[] buf=new byte[16384];
          for(int k;(k=stream.read(buf))!=-1;){actual+=k;require(actual<=META_LIMIT,"signing metadata expansion");}
        }
        require(actual==size,"signing metadata size mismatch");manifest|=mf;
      }
    }
    require(manifest,"missing standard JAR manifest");
  }

  public static void main(String[] args)throws Exception{
    require(System.in.read()==1,"native process gate");
    require(args.length==8,"fixed verifier args");
    Path jar=Path.of(args[0]);String expected=args[1],size=args[2],cert=args[3],pkg=args[4],code=args[5],version=args[6],lib=args[7];
    require(jar.isAbsolute()&&expected.matches("[0-9a-f]{64}")&&cert.matches("[0-9a-f]{64}")
      &&Long.toString(Files.size(jar)).equals(size)&&digest(jar).equals(expected),"review digest and size");
    preflight(jar);
    var seen=new HashSet<String>();var payloads=new HashSet<String>();var folded=new HashMap<String,String>();
    byte[] manifest=null;int classes=0,count=0;long total=0;
    String signatureAlias=null,blockAlias=null;boolean standardManifest=false;
    try(JarFile file=new JarFile(jar.toFile(),true)){
      var standard=file.getManifest();require(standard!=null,"missing JAR manifest");
      var attrs=standard.getMainAttributes();
      for(String key:List.of("Class-Path","Main-Class","Premain-Class","Agent-Class","Launcher-Agent-Class","Multi-Release"))
        require(attrs.getValue(key)==null,"unexpected JAR loader attribute");
      for(var entries=file.entries();entries.hasMoreElements();){
        var entry=entries.nextElement();String n=entry.getName();
        require(++count<=4096&&path(n)&&seen.add(n),"archive path or exact duplicate");
        // Class names are case-sensitive; no archive is extracted. Permit
        // only same-directory .class case aliases as in admitted Komga.
        String prior=folded.putIfAbsent(n.toLowerCase(Locale.ROOT),n);
        if(prior!=null)require(prior.endsWith(".class")&&n.endsWith(".class")
          &&prior.substring(0,prior.lastIndexOf('/')+1).equals(n.substring(0,n.lastIndexOf('/')+1)),"non-class or directory case alias");
        if(entry.isDirectory())continue;
        String lower=n.toLowerCase(Locale.ROOT);
        require(!lower.endsWith(".jar")&&!lower.endsWith(".apk")&&!lower.endsWith(".dll")&&!lower.endsWith(".so")
          &&!lower.endsWith(".exe")&&!lower.endsWith(".dylib")&&!lower.startsWith("meta-inf/versions/"),"embedded executable/archive");
        boolean mf=n.equals("META-INF/MANIFEST.MF"),sf=n.matches("META-INF/[A-Z0-9_-]{1,8}\\.SF"),
          block=n.matches("META-INF/[A-Z0-9_-]{1,8}\\.(RSA|DSA|EC)");
        if(sf){require(signatureAlias==null,"multiple signature files");signatureAlias=n.substring(9,n.lastIndexOf('.'));}
        if(block){require(blockAlias==null,"multiple signature blocks");blockAlias=n.substring(9,n.lastIndexOf('.'));}
        standardManifest|=mf;
        var xml=n.equals("AndroidManifest.xml")?new ByteArrayOutputStream():null;
        long bytes=0;
        try(var stream=file.getInputStream(entry)){
          byte[] buf=new byte[16384];
          for(int k;(k=stream.read(buf))!=-1;){
            bytes+=k;total+=k;
            require(bytes<=FILE_LIMIT&&total<=EXPANDED_LIMIT,"bounded expanded archive");
            if(xml!=null){require(bytes<=65536,"XML limit");xml.write(buf,0,k);}
          }
        }
        require(entry.getSize()==bytes,"entry size");
        if(mf||sf||block)continue;
        var signers=entry.getCodeSigners();
        require(signers!=null&&signers.length==1,"unsigned or mixed payload");
        require(hex(signers[0].getSignerCertPath().getCertificates().get(0).getEncoded()).equals(cert),"unapproved signer");
        payloads.add(n);if(n.endsWith(".class"))classes++;
        if(xml!=null)manifest=xml.toByteArray();
      }
    }
    require(signatureAlias!=null&&signatureAlias.equals(blockAlias)&&standardManifest&&classes>0&&!payloads.isEmpty(),"signature inventory");
    String clazz=entrypoint(manifest,pkg,code,version,lib);
    require(payloads.contains(clazz.replace('.','/')+".class")&&digest(jar).equals(expected),"exact entrypoint and retained bytes");
    System.out.println("PASSIVE\t"+expected+"\t"+size+"\t"+cert+"\t"+pkg+"\t"+code+"\t"+version+"\t"+lib+"\t"+clazz+"\t"+classes+"\t"+payloads.size());
  }
}
