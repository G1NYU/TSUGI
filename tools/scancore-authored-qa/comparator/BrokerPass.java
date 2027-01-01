package com.tsugi.fixture.broker;
import okhttp3.Interceptor;
import okhttp3.Response;
import java.io.IOException;
/** Authored seam proof only: no connect, retry, cache or ambient bridge. */
public final class BrokerPass implements Interceptor {
    public static final BrokerPass INSTANCE=new BrokerPass();
    public BrokerPass(){}
    @Override public Response intercept(Chain chain)throws IOException{return chain.proceed(chain.request());}
}
