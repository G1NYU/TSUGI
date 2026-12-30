import java.io.*;
import java.util.*;
import java.util.jar.*;
import java.security.*;
import java.security.cert.*;
public final class VerifyJar {
  static final String CERT="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2";
  public static void main(String[] args) throws Exception {
    int classes=0,payloads=0;
    try(JarFile jar=new JarFile(args[0],true)){
      for(var entry:Collections.list(jar.entries())){
        if(entry.isDirectory())continue;
        String n=entry.getName();
        if(n.equals("META-INF/MANIFEST.MF")||n.equals("META-INF/CERT.SF")||n.equals("META-INF/CERT.RSA"))continue;
        try(var in=jar.getInputStream(entry)){in.transferTo(OutputStream.nullOutputStream());}
        var signers=entry.getCodeSigners();
        if(signers==null||signers.length!=1)throw new SecurityException("unsigned or multiple signers");
        var cert=signers[0].getSignerCertPath().getCertificates().get(0);
        String fp=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
        if(!fp.equals(CERT))throw new SecurityException("wrong signer");
        if(n.endsWith(".class"))classes++;
        payloads++;
      }
    }
    if(classes!=Integer.parseInt(args[1]))throw new SecurityException("class inventory mismatch");
    System.out.println("PUBLISHER_JAR_SIGNATURE_COVERAGE_OK classes="+classes+" signedPayloads="+payloads);
  }
}
