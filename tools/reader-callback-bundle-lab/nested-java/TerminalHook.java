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
    public static void bind(Call call){NestedTransport.bind(call);}
    public static void verify(OkHttpClient client){
        TerminalAgent.verify();
        var list=client.interceptors();
        if(list.isEmpty()||list.getLast()!=TERMINAL||list.stream().filter(i->i==TERMINAL).count()!=1)TerminalAgent.fail();
    }
    private static final class Terminal implements Interceptor {
        @Override public Response intercept(Chain chain) throws IOException {
            callbacks.incrementAndGet();
            return NestedTransport.intercept(chain);
        }
    }
}
