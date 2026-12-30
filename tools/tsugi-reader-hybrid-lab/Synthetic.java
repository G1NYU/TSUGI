
package tsugi.bench;
import eu.kanade.tachiyomi.source.online.HttpSource;
import eu.kanade.tachiyomi.source.model.*;
import kotlin.coroutines.Continuation;
import java.lang.reflect.*;
import java.util.*;
public final class Synthetic extends HttpSource {
  public long getId(){ return 922337203685477000L; }
  public String getName(){ return "TSUGI Synthetic"; }
  public String getLang(){ return "en"; }
  public boolean getSupportsLatest(){ return true; }
  public String getBaseUrl(){ return System.getenv("TSUGI_BENCH_IMAGE_URL"); }
  public String getMangaUrl(SManga m){ return getBaseUrl()+m.getUrl(); }
  public String getChapterUrl(SChapter c){ return getBaseUrl()+c.getUrl(); }
  public FilterList getFilterList(){try{return (FilterList)make("FilterList");}catch(Exception e){throw new RuntimeException(e);}}
  public Object getPopularManga(int page,Continuation c){try{return make("MangasPage",List.of(manga()),false);}catch(Exception e){throw new RuntimeException(e);}}
  public Object getLatestUpdates(int page,Continuation c){return getPopularManga(page,c);}
  public Object getSearchManga(int page,String query,FilterList filters,Continuation c){return getPopularManga(page,c);}
  public Object getMangaUpdate(SManga m,List chapters,boolean details,boolean getChapters,Continuation c){try{return make("SMangaUpdate",manga(),List.of(chapter()));}catch(Exception e){throw new RuntimeException(e);}}
  public Object getPageList(SChapter c,Continuation cont){try{return List.of(make("Page",0,"/fixture/page",getBaseUrl()+"/synthetic.png",null));}catch(Exception e){throw new RuntimeException(e);}}
  static Object model(String name) throws Exception {
    Class<?> c=Class.forName("eu.kanade.tachiyomi.source.model."+name);
    Object companion=c.getField("Companion").get(null);
    return companion.getClass().getMethod("create").invoke(companion);
  }
  static void set(Object o,String n,Class<?> t,Object v)throws Exception{o.getClass().getMethod(n,t).invoke(o,v);}
  static Object manga()throws Exception { Object o=model("SManga");set(o,"setUrl",String.class,"/fixture/title");set(o,"setTitle",String.class,"TSUGI Synthetic Title");set(o,"setDescription",String.class,"Inert benchmark");return o; }
  static Object chapter()throws Exception { Object o=model("SChapter");set(o,"setUrl",String.class,"/fixture/chapter");set(o,"setName",String.class,"Chapter 1");set(o,"setChapter_number",float.class,1f);return o; }
  static Object make(String n,Object... args)throws Exception {
    Class<?> c=Class.forName("eu.kanade.tachiyomi.source.model."+n);
    for(Constructor<?> x:c.getConstructors()) if(x.getParameterCount()==args.length)try{return x.newInstance(args);}catch(IllegalArgumentException e){}
    if(n.equals("FilterList"))for(Constructor<?> x:c.getConstructors())if(x.getParameterCount()==1&&x.getParameterTypes()[0].isArray())return x.newInstance(Array.newInstance(x.getParameterTypes()[0].getComponentType(),0));
    if(n.equals("Page")&&args.length==4)return make(n,args[0],args[1],args[2]);
    throw new IllegalStateException("constructor "+n+" argc "+args.length);
  }
}
