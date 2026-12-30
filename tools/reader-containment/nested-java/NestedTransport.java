package lab;
import okhttp3.*;
import okio.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;

public final class NestedTransport {
    static final int CALLBACK=0x7f,VERSION=2;
    static final int MAX_META=32768,MAX_BODY=262144,MAX_REPLY=16*1024*1024;
    private static Context active;
    private static final IdentityHashMap<Call,Context> bound=new IdentityHashMap<>();
    public static synchronized void begin(DataInputStream in,DataOutputStream out,long outer,long source,int op){
        if(active!=null||!bound.isEmpty()||in==null||out==null||outer<=0||source==0||
            !Set.of(2,3,4,5,7,8,9,10).contains(op))throw new IllegalStateException();
        active=new Context(in,out,outer,source,op);
    }
    public static synchronized void end(){
        if(active==null||active.owner!=Thread.currentThread())throw new IllegalStateException();
        bound.clear();active=null;
    }
    // Called only by the exact classfile hook at newCall return. A foreign
    // thread cannot borrow an active context; its unbound Call fails closed.
    static synchronized void bind(Call call){
        Context c=active;
        if(c==null||c.owner!=Thread.currentThread())return;
        if(call==null||bound.size()>=64||bound.put(call,c)!=null)throw new IllegalStateException();
    }
    static synchronized boolean isActive(){return active!=null;}
    private record Context(DataInputStream in,DataOutputStream out,long outer,long source,int op,Sequence sequence,Thread owner){
        Context(DataInputStream in,DataOutputStream out,long outer,long source,int op){this(in,out,outer,source,op,new Sequence(),Thread.currentThread());}
    }
    private static final class Sequence {long next=1;}
    private static String quote(String s) throws IOException {
        if(s.length()>8192)throw new IOException("field cap");
        StringBuilder b=new StringBuilder("\"");
        for(int i=0;i<s.length();i++){
            char c=s.charAt(i);
            if(c=='"'||c=='\\')b.append('\\').append(c);
            else if(c<32 || c>126)b.append(String.format(Locale.ROOT,"\\u%04x",(int)c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
    private static byte[] body(RequestBody b) throws IOException {
        if(b==null)return new byte[0];
        long declared=b.contentLength();
        if(declared<0||declared>MAX_BODY||b.isDuplex()||b.isOneShot())throw new IOException("body cap");
        Buffer dst=new Buffer();
        Sink bound=new Sink(){
            long total=0;
            public void write(Buffer src,long count)throws IOException{
                if(count<0||count>MAX_BODY-total)throw new IOException("body cap");
                total+=count;dst.write(src,count);
            }
            public Timeout timeout(){return Timeout.NONE;}
            public void flush(){}
            public void close(){}
        };
        try(BufferedSink sink=Okio.buffer(bound)){b.writeTo(sink);sink.flush();}
        if(dst.size()!=declared)throw new IOException("body length");
        return dst.readByteArray();
    }
    static synchronized Response intercept(Interceptor.Chain chain)throws IOException{
        var c=bound.remove(chain.call());if(c==null||c!=active)throw new IOException("no exact active Call binding");
        var r=chain.request();
        byte[] body=body(r.body());
        long seq=c.sequence.next;
        if(seq<=0||seq>24)throw new IOException("callback cap");
        StringBuilder meta=new StringBuilder("{\"version\":1,\"seq\":"+seq+",\"source\":"+quote(Long.toString(c.source))+",\"method\":"+quote(r.method())+",\"url\":"+quote(r.url().toString())+",\"headers\":[");
        int count=r.headers().size();if(count>24)throw new IOException("headers cap");
        for(int i=0;i<count;i++){
            if(i>0)meta.append(',');
            meta.append("{\"name\":").append(quote(r.headers().name(i))).append(",\"value\":").append(quote(r.headers().value(i))).append('}');
            if(meta.length()>MAX_META)throw new IOException("headers cap");
        }
        if(r.body()!=null&&r.body().contentType()!=null&&r.header("Content-Type")==null){
            if(count>=24)throw new IOException("headers cap");
            if(count>0)meta.append(',');
            meta.append("{\"name\":\"Content-Type\",\"value\":").append(quote(r.body().contentType().toString())).append('}');
        }
        meta.append("],\"body_len\":").append(body.length).append('}');
        byte[] m=meta.toString().getBytes(StandardCharsets.UTF_8);if(m.length>MAX_META)throw new IOException("metadata cap");
        c.sequence.next++;
        var out=c.out;
        out.writeInt(19+18+m.length+body.length);
        out.writeByte(VERSION);out.writeByte(CALLBACK);out.writeLong(c.outer);out.writeLong(c.source);out.writeByte(4);
        out.writeByte(1);out.writeByte(c.op);out.writeLong(seq);out.writeInt(m.length);out.writeInt(body.length);out.write(m);out.write(body);out.flush();
        var in=c.in;int n=in.readInt();
        // response request-style header (18 bytes), nested scope + result (18 bytes).
        if(n<36||n>36+128+MAX_REPLY||in.readUnsignedByte()!=VERSION||in.readUnsignedByte()!=CALLBACK||
            in.readLong()!=c.outer||in.readLong()!=c.source||in.readUnsignedByte()!=1||in.readUnsignedByte()!=c.op||in.readLong()!=seq)
            throw new IOException("callback scope");
        int status=in.readUnsignedShort();int mimeLen=in.readUnsignedShort();int size=in.readInt();
        if(mimeLen>128||size<0||size>MAX_REPLY||n!=36+mimeLen+size)throw new IOException("callback lengths");
        byte[] mime=in.readNBytes(mimeLen), data=in.readNBytes(size);
        if(mime.length!=mimeLen||data.length!=size)throw new EOFException();
        if(status==0)throw new IOException("native request refused");
        if(status<200||status>=300||mimeLen==0)throw new IOException("native response rejected");
        // Only native bounded MIME/length, never arbitrary remote headers.
        for(byte v:mime) if(v<32||v>126)throw new IOException("native MIME invalid");
        String mimeValue=new String(mime,StandardCharsets.US_ASCII);
        MediaType type=MediaType.get(mimeValue);
        return new Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(status).message("OK")
            .header("Content-Type",mimeValue).header("Content-Length",Integer.toString(data.length))
            .body(ResponseBody.create(data,type)).build();
    }
}
