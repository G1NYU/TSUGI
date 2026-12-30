import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.jar.*;

/** Passive exact publisher admission. This file never creates a publisher classloader. */
public final class VerifyPublisher {
  static final String CERT="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2";
  static final String CLASS="keiyoushi.source.Generated";
  record Case(String sha,long size,int entries,int classes,int payloads,String code,String version){}
  static final Map<String,Case> CASES=Map.of(
    "webnex",new Case("058fcf325badd126e97beb147b34c3567f7862458acb72d76b37b4f78d381bd2",224384,176,166,173,"106015","1.6.15"),
    "weebcentral",new Case("8a1df26de781dc53814d4fef85697c513eb468d66f2a09d1238892f4c46c66eb",180802,132,122,129,"106030","1.6.30"));
  public static void main(String[] args)throws Exception{
    VerifyJar.require(args.length==2&&CASES.containsKey(args[0]),"one fixed case and native staged path");
    var c=CASES.get(args[0]);String pkg="eu.kanade.tachiyomi.extension.en."+args[0];
    Path jar=Path.of(args[1]);
    VerifyJar.require(jar.isAbsolute()&&Files.size(jar)==c.size()&&VerifyJar.digest(jar).equals(c.sha()),"exact pinned publisher bytes");
    var seen=new HashSet<String>();var payloads=new HashSet<String>();var folded=new HashMap<String,String>();
    byte[] manifest=null;int classes=0,count=0,classAliases=0;long total=0;
    boolean sf=false,block=false,mf=false;
    try(JarFile file=new JarFile(jar.toFile(),true)){
      var attributes=file.getManifest().getMainAttributes();
      for(String key:List.of("Class-Path","Premain-Class","Agent-Class","Launcher-Agent-Class","Main-Class"))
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
    VerifyJar.require(sf&&block&&mf&&count==c.entries()&&classes==c.classes()&&payloads.size()==c.payloads(),"exact signed payload inventory");
    String declared=VerifyJar.entrypoint(manifest,pkg,c.code(),c.version(),"1.6");
    VerifyJar.require(declared.equals(CLASS)&&payloads.contains(CLASS.replace('.','/')+".class")&&VerifyJar.digest(jar).equals(c.sha()),"exact manifest class");
    // All publisher bytes were only read as data. Source IDs remain metadata
    // until the separately reviewed contained host actually enumerates them.
    System.out.println("PASSIVE_PUBLISHER\t"+args[0]+"\t"+c.sha()+"\t"+CERT+"\t"+pkg+"\t"+c.code()+"\t"+c.version()+"\t1.6\t"+CLASS+"\t"+classes+"\t"+payloads.size()+"\t"+classAliases);
  }
}
