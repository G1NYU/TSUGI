package lab;
import okhttp3.*;
import okio.Buffer;
import java.io.IOException;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

public final class TerminalHook {
    static final AtomicInteger callbacks=new AtomicInteger();
    static final Interceptor TERMINAL=new Terminal();
    public static void append(OkHttpClient.Builder builder){
        List<Interceptor> list=builder.interceptors();
        list.removeIf(i->i==TERMINAL);
        list.add(TERMINAL);
    }
    public static void verify(OkHttpClient client){
        TerminalAgent.verify();
        var list=client.interceptors();
        if(list.isEmpty()||list.getLast()!=TERMINAL||list.stream().filter(i->i==TERMINAL).count()!=1)TerminalAgent.fail();
    }
    private static final class Terminal implements Interceptor {
        @Override public Response intercept(Chain chain) throws IOException {
            Request r=chain.request();
            callbacks.incrementAndGet();
            if(NestedTransport.isActive()) return NestedTransport.intercept(chain);
            // Authored local in-memory transport substitute; actual Rust broker tested independently.
            if(!r.url().toString().equals("https://fixture.example.com/catalogue")||
                r.header("Authorization")!=null||r.header("Cookie")!=null||r.headers("X-Fixture").size()>1)throw new IOException("fixture rejected");
            if(r.method().equals("POST")){
                var body=r.body();
                if(body==null||body.contentLength()<0||body.contentLength()>64||body.isDuplex()||body.isOneShot())throw new IOException("fixture body refused");
                var buf=new Buffer();body.writeTo(buf);
                if(!buf.readUtf8().equals("{\"q\":\"authored\"}"))throw new IOException("fixture body mismatch");
            }else if(!r.method().equals("GET"))throw new IOException("fixture method refused");
            String result=r.header("X-Fixture")!=null?"transformed":"default";
            return new Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                .body(ResponseBody.create(result,MediaType.get("text/plain"))).build();
        }
    }
}
