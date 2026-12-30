import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.jar.*;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.*;

/** Private fixture verifier. Never places an extension on the verifier classpath. */
public final class VerifyJar {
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
  public static void main(String[] args)throws Exception{
    require(args.length==8,"fixed verifier args");
    Path jar=Path.of(args[0]);String expected=args[1],cert=args[2],pkg=args[3],code=args[4],version=args[5],lib=args[6];
    require(jar.isAbsolute()&&expected.matches("[0-9a-f]{64}")&&cert.matches("[0-9a-f]{64}")&&digest(jar).equals(expected),"review digest");
    var seen=new HashSet<String>();var payloads=new HashSet<String>();byte[] manifest=null;
    long total=0;int count=0;boolean sf=false,signature=false,standardManifest=false;
    try(JarFile file=new JarFile(jar.toFile(),true)){
      for(var enumeration=file.entries();enumeration.hasMoreElements();){
        var entry=enumeration.nextElement();
        String n=entry.getName();
        require(++count<=4096&&path(n)&&seen.add(n.toLowerCase(Locale.ROOT)),"archive paths or duplicate");
        if(entry.isDirectory())continue;
        String lower=n.toLowerCase(Locale.ROOT);
        require(!lower.endsWith(".jar")&&!lower.endsWith(".apk")&&!lower.endsWith(".dll")&&!lower.endsWith(".so")&&!lower.endsWith(".exe")&&!lower.endsWith(".dylib"),"embedded executable/archive");
        boolean signatureFile=n.equals("META-INF/FIXTURE.SF"),block=n.equals("META-INF/FIXTURE.RSA"),mf=n.equals("META-INF/MANIFEST.MF");
        // Test signer alias only. A real-publisher verifier must explicitly support reviewed
        // signature metadata names, rather than skipping arbitrary META-INF payloads.
        sf|=signatureFile;signature|=block;standardManifest|=mf;
        var xml=n.equals("AndroidManifest.xml")?new ByteArrayOutputStream():null;
        long bytes=0;
        try(var stream=file.getInputStream(entry)){
          byte[] buf=new byte[16384];
          for(int k;(k=stream.read(buf))!=-1;){
            bytes+=k;total+=k;
            require(bytes<=FILE_LIMIT&&total<=EXPANDED_LIMIT,"inflated archive limit");
            if(xml!=null){require(bytes<=65536,"XML limit");xml.write(buf,0,k);}
          }
        }
        require(entry.getSize()==bytes,"entry size");
        if(mf||signatureFile||block)continue;
        var signers=entry.getCodeSigners();
        require(signers!=null&&signers.length==1,"unsigned or mixed payload");
        var leaf=signers[0].getSignerCertPath().getCertificates().get(0);
        require(hex(leaf.getEncoded()).equals(cert),"unapproved signer");
        payloads.add(n);
        if(xml!=null)manifest=xml.toByteArray();
      }
    }
    require(sf&&signature&&standardManifest&&!payloads.isEmpty(),"signature inventory");
    String clazz=entrypoint(manifest,pkg,code,version,lib);
    require(payloads.contains(clazz.replace('.','/')+".class")&&digest(jar).equals(expected),"entrypoint and retained bytes");
    require(args[7].equals("owned-fixture")&&pkg.startsWith("eu.kanade.tachiyomi.extension.en.tsugilab")&&clazz.equals("fixture.SourceFactory"),"only authored fixture may execute");
    String[] ids;
    // The only executable class is a fixture signed in this disposable job.
    // No ambient classpath, writable-directory scan, or real publisher is admitted.
    try(var loader=new URLClassLoader(new URL[]{jar.toUri().toURL()},null)){
      Class<?> c=Class.forName(clazz,true,loader);
      require(c.getClassLoader()==loader&&Path.of(c.getProtectionDomain().getCodeSource().getLocation().toURI()).toRealPath().equals(jar.toRealPath()),"exact class origin");
      ids=(String[])c.getMethod("ids").invoke(null);
    }
    require(ids.length>0&&ids.length<=256,"source inventory bounds");
    var unique=new TreeSet<String>();
    for(String id:ids)require(Long.parseLong(id)!=0&&Long.toString(Long.parseLong(id)).equals(id)&&unique.add(id),"source id");
    require(digest(jar).equals(expected),"loaded bytes changed");
    System.out.println("ADMISSION\t"+expected+"\t"+cert+"\t"+pkg+"\t"+code+"\t"+version+"\t"+lib+"\t"+clazz+"\t"+String.join(",",unique));
  }
}
