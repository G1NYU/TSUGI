import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.jar.*;

/** Passive exact Komga admission. This file never creates a publisher classloader. */
public final class VerifyKomga {
  static final String SHA="d5818dc3b545d5758cd520922e70d4a170930951a54370c7babe60293cf70ff8";
  static final String CERT="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2";
  static final String PKG="eu.kanade.tachiyomi.extension.all.komga";
  static final String CLASS="keiyoushi.source.Generated";
  public static void main(String[] args)throws Exception{
    VerifyJar.require(args.length==1,"one native staged path");
    Path jar=Path.of(args[0]);
    VerifyJar.require(jar.isAbsolute()&&Files.size(jar)==303832&&VerifyJar.digest(jar).equals(SHA),"exact pinned Komga bytes");
    var seen=new HashSet<String>();var payloads=new HashSet<String>();var folded=new HashMap<String,String>();
    byte[] manifest=null;int classes=0,count=0,classAliases=0;long total=0;
    boolean sf=false,block=false,mf=false;
    try(JarFile file=new JarFile(jar.toFile(),true)){
      var attributes=file.getManifest().getMainAttributes();
      for(String key:List.of("Class-Path","Premain-Class","Agent-Class","Launcher-Agent-Class"))
        VerifyJar.require(attributes.getValue(key)==null,"unexpected JAR manifest loader attribute");
      for(var entries=file.entries();entries.hasMoreElements();){
        var entry=entries.nextElement();String n=entry.getName();
        VerifyJar.require(++count<=4096&&VerifyJar.path(n)&&seen.add(n),"archive path or exact duplicate: "+n);
        // Entire signed JAR is never extracted; JVM class names are case-sensitive.
        String prior=folded.putIfAbsent(n.toLowerCase(Locale.ROOT),n);
        if(prior!=null){
          VerifyJar.require(prior.endsWith(".class")&&n.endsWith(".class")
            &&prior.substring(0,prior.lastIndexOf('/')+1).equals(n.substring(0,n.lastIndexOf('/')+1)),"non-class or directory case alias");
          classAliases++;
        }
        if(entry.isDirectory())continue;
        String lower=n.toLowerCase(Locale.ROOT);
        VerifyJar.require(!lower.endsWith(".jar")&&!lower.endsWith(".apk")&&!lower.endsWith(".dll")&&!lower.endsWith(".so")
          &&!lower.endsWith(".exe")&&!lower.endsWith(".dylib"),"embedded executable/archive");
        boolean signature=n.equals("META-INF/CERT.SF"),signatureBlock=n.equals("META-INF/CERT.RSA"),standardManifest=n.equals("META-INF/MANIFEST.MF");
        sf|=signature;block|=signatureBlock;mf|=standardManifest;
        var xml=n.equals("AndroidManifest.xml")?new ByteArrayOutputStream():null;
        long bytes=0;
        try(var stream=file.getInputStream(entry)){
          byte[] buf=new byte[16384];
          for(int k;(k=stream.read(buf))!=-1;){
            bytes+=k;total+=k;
            VerifyJar.require(bytes<=VerifyJar.FILE_LIMIT&&total<=VerifyJar.EXPANDED_LIMIT,"bounded expanded archive");
            if(xml!=null){VerifyJar.require(bytes<=65536,"XML limit");xml.write(buf,0,k);}
          }
        }
        VerifyJar.require(bytes==entry.getSize(),"entry size mismatch");
        if(signature||signatureBlock||standardManifest)continue;
        var signers=entry.getCodeSigners();
        VerifyJar.require(signers!=null&&signers.length==1,"unsigned or mixed signer");
        VerifyJar.require(VerifyJar.hex(signers[0].getSignerCertPath().getCertificates().get(0).getEncoded()).equals(CERT),"unapproved signer");
        payloads.add(n);if(n.endsWith(".class"))classes++;
        if(xml!=null)manifest=xml.toByteArray();
      }
    }
    VerifyJar.require(sf&&block&&mf&&classes==191&&payloads.size()==204,"exact signed payload inventory");
    String declared=VerifyJar.entrypoint(manifest,PKG,"106078","1.6.78","1.6");
    VerifyJar.require(declared.equals(CLASS)&&payloads.contains(CLASS.replace('.','/')+".class")&&VerifyJar.digest(jar).equals(SHA),"exact manifest class");
    // All publisher bytes were only read as data. Source IDs remain metadata
    // until the separately reviewed contained host actually enumerates them.
    System.out.println("PASSIVE_KOMGA\t"+SHA+"\t"+CERT+"\t"+PKG+"\t106078\t1.6.78\t1.6\t"+CLASS+"\t191\t204\t"+classAliases);
  }
}
