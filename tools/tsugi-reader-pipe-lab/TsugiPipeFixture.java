import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.util.Base64;

// Authored inert fixture only. No library, sockets, paths, subprocesses or
// network capabilities. stdout is binary protocol, stderr is not data.
public final class TsugiPipeFixture {
    static final int VERSION=1, REQUEST_MAX=2048, JSON=1, IMAGE=2;
    static final long SOURCE=922337203685477000L, OTHER=-922337203685477000L;
    static final byte[] PNG=Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=");
    static final boolean[] switches={false,false};
    static final boolean[] layouts={false,false};
    static long openSource=0;
    static boolean openSecond=false;
    static long lastSeq=0;
    static int sourceIndex(long source) throws IOException {
        if(source==SOURCE)return 0;
        if(source==OTHER)return 1;
        throw new IOException("invalid source");
    }
    static void require(boolean valid) throws IOException {if(!valid)throw new IOException("invalid request");}
    static boolean bool(DataInputStream d) throws IOException {int b=d.readUnsignedByte();require(b<=1);return b==1;}
    static String text(DataInputStream d) throws IOException {
        int n=d.readUnsignedShort();require(n<=1200);
        byte[] bytes=d.readNBytes(n);require(bytes.length==n);
        return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
    }
    static String identity(String kind,long source,boolean second){
        String id=Long.toString(source)+(kind.equals("source")?"":":fixture-"+(kind.equals("manga")?"title":"chapter")+(second?"2":""));
        return "{\"kind\":\""+kind+"\",\"engine\":\"hybrid-lab\",\"id\":\""+id+"\"}";
    }
    static String title(long source,boolean second){
        return "TSUGI Synthetic "+(source==OTHER?"Other ":"")+"Title"+(second?" 2":"");
    }
    static String manga(long source,boolean second){
        return "{\"identity\":"+identity("manga",source,second)+",\"title\":\""+title(source,second)+"\",\"authors\":[],\"contentRating\":null}";
    }
    static String chapter(long source,boolean second){
        return "{\"identity\":"+identity("chapter",source,second)+",\"title\":\"Chapter "+(second?2:1)+"\",\"number\":"+(second?2:1)+",\"scanlator\":\"TSUGI Lab\",\"dateUpload\":"+(second?1735776000000L:1735689600000L)+"}";
    }
    static String inventory(){
        return "{\"engine\":\"hybrid-lab\",\"complete\":true,\"totalCount\":2,\"nodes\":["
            +"{\"identity\":"+identity("source",SOURCE,false)+",\"name\":\"TSUGI Synthetic\",\"lang\":\"en\",\"supportsLatest\":true,\"isConfigurable\":true,\"contentWarning\":\"SAFE\"},"
            +"{\"identity\":"+identity("source",OTHER,false)+",\"name\":\"TSUGI Synthetic Other\",\"lang\":\"fr\",\"supportsLatest\":true,\"isConfigurable\":true,\"contentWarning\":\"SAFE\"}]}";
    }
    static String preferences(int i){
        return "{\"preferences\":[{\"position\":0,\"key\":\"fixture_switch\",\"type\":\"switch\",\"title\":\"Fixture switch\",\"value\":"+switches[i]+"},{\"position\":1,\"key\":\"fixture_layout\",\"type\":\"list\",\"title\":\"Fixture layout\",\"value\":\""+(layouts[i]?"comfortable":"compact")+"\",\"entries\":[\"Compact\",\"Comfortable\"],\"entryValues\":[\"compact\",\"comfortable\"]}]}";
    }
    static void frame(DataOutputStream out, int op,long seq,long src,int type,byte[] payload) throws IOException {
        out.writeInt(19+payload.length);out.writeByte(VERSION);out.writeByte(op);out.writeLong(seq);out.writeLong(src);out.writeByte(type);out.write(payload);out.flush();
    }
    static void mainLoop(String fault) throws Exception {
        DataInputStream in=new DataInputStream(new BufferedInputStream(System.in));
        DataOutputStream out=new DataOutputStream(new BufferedOutputStream(System.out));
        if(fault.equals("no-read")) {Thread.sleep(60_000);return;}
        while(true){
            int length;
            try{length=in.readInt();}catch(EOFException end){return;}
            require(length>=18&&length<=REQUEST_MAX);
            byte[] data=in.readNBytes(length);require(data.length==length);
            DataInputStream d=new DataInputStream(new ByteArrayInputStream(data));
            require(d.readUnsignedByte()==VERSION);
            int op=d.readUnsignedByte();long seq=d.readLong(),src=d.readLong();
            require(seq>0&&seq==lastSeq+1);lastSeq=seq;
            if(fault.equals("exit"))return;
            if(fault.equals("truncated")){out.writeInt(19);out.writeByte(VERSION);out.flush();return;}
            if(fault.equals("oversized")){
                out.writeInt(3*1024*1024);out.flush();
                // Intentionally block on the pipe if the parent stops reading.
                // Bounded small allocation, not an actual large data source.
                byte[] fill=new byte[4096];for(int i=0;i<768;i++){out.write(fill);out.flush();}
                return;
            }
            if(fault.equals("stall")){Thread.sleep(60_000);return;}
            if(fault.equals("wrong-version")){out.writeInt(19);out.writeByte(99);out.writeByte(op);out.writeLong(seq);out.writeLong(src);out.writeByte(JSON);out.flush();return;}
            if(fault.equals("wrong-op")){frame(out,op+1,seq,src,JSON,new byte[0]);return;}
            if(fault.equals("wrong-seq")){frame(out,op,seq+1,src,JSON,new byte[0]);return;}
            if(fault.equals("wrong-source")){frame(out,op,seq,OTHER,JSON,new byte[0]);return;}
            if(fault.equals("wrong-kind")){frame(out,op,seq,src,IMAGE,PNG);return;}
            if(fault.equals("bad-json")){frame(out,op,seq,src,JSON,new byte[]{'{'});Thread.sleep(60_000);return;}
            String result=null;
            int type=JSON;
            byte[] bytes=null;
            if(op==1){require(src==0);result=inventory();}
            else{
                int i=sourceIndex(src);
                switch(op){
                    case 2:{
                        int mode=d.readUnsignedByte(),page=d.readUnsignedByte(),selection=d.readUnsignedByte();
                        require(mode<=2&&page>=1&&page<=2&&(selection<=1||selection==255));
                        String query=text(d);
                        require(mode==2?!query.isBlank()&&query.codePointCount(0,query.length())<=300:query.isEmpty());
                        require(query.codePoints().noneMatch(Character::isISOControl));
                        require(selection==255||mode==2);
                        boolean filtered=selection==1,second=page==2||filtered;
                        result="{\"engine\":\"hybrid-lab\",\"items\":["+(filtered&&page==2?"":manga(src,second))+"],\"hasNextPage\":"+(page==1&&!filtered)+"}";
                        break;
                    }
                    case 3:{boolean second=bool(d);result="{\"engine\":\"hybrid-lab\",\"manga\":"+manga(src,second)+",\"chapters\":["+chapter(src,second)+"]}";break;}
                    case 4:{boolean second=bool(d);require(openSource==0);openSource=src;openSecond=second;result="{\"identity\":"+identity("chapter",src,second)+",\"pageCount\":1}";break;}
                    case 5:{boolean second=bool(d);int page=d.readUnsignedByte();require(openSource==src&&openSecond==second&&page==0);type=IMAGE;bytes=PNG;break;}
                    case 6:{boolean second=bool(d);require(openSource==src&&openSecond==second);openSource=0;result="{\"closed\":true}";break;}
                    case 7:{result="{\"filters\":[{\"name\":\"Fixture category\",\"type\":\"select\",\"state\":0,\"values\":[\"All\",\"Second\"]}]}";break;}
                    case 8:{result=preferences(i);break;}
                    case 9:{require(openSource==0);int position=d.readUnsignedByte();boolean value=bool(d);require(position<=1);if(position==0)switches[i]=value;else layouts[i]=value;result=preferences(i);break;}
                    default:throw new IOException("unknown operation");
                }
            }
            require(d.available()==0);
            frame(out,op,seq,src,type,bytes!=null?bytes:result.getBytes(StandardCharsets.UTF_8));
        }
    }
    public static void main(String[] args) throws Exception {
        if(args.length!=1||System.getenv("TSUGI_PIPE_LAB_SYNTHETIC_SECRET")!=null)throw new IOException("fixture mode/environment invalid");
        mainLoop(args[0]);
    }
}
