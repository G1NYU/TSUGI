package lab;
import javax.net.SocketFactory;
import java.net.*;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicInteger;
final class NoSocket extends SocketFactory {
    static final NoSocket INSTANCE=new NoSocket();
    static final AtomicInteger attempts=new AtomicInteger();
    private Socket fail()throws IOException{attempts.incrementAndGet();throw new IOException("forbidden socket");}
    public Socket createSocket()throws IOException{return fail();}
    public Socket createSocket(String h,int p)throws IOException{return fail();}
    public Socket createSocket(String h,int p,InetAddress a,int b)throws IOException{return fail();}
    public Socket createSocket(InetAddress h,int p)throws IOException{return fail();}
    public Socket createSocket(InetAddress h,int p,InetAddress a,int b)throws IOException{return fail();}
}
