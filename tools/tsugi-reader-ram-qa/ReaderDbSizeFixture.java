// Run only on a closed disposable QA H2 database, never on a user library.
import java.nio.file.*;
import java.sql.*;
import java.util.Random;
import java.io.ByteArrayInputStream;
public final class ReaderDbSizeFixture {
  public static void main(String[] args) throws Exception {
    if(args.length!=1) throw new IllegalArgumentException("Expected private QA DB path");
    Path file=Path.of(args[0]).toAbsolutePath().normalize();
    if(!file.getFileName().toString().equals("database.mv.db") || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) ||
       Files.size(file)>8L*1024*1024 || !Files.isRegularFile(file.resolveSibling(".tsugi-read.key"),LinkOption.NOFOLLOW_LINKS))
      throw new IllegalArgumentException("Expected small closed authentic disposable H2 database");
    String db=file.toString().substring(0,file.toString().length()-".mv.db".length());
    Class.forName("org.h2.Driver");
    try(Connection c=DriverManager.getConnection("jdbc:h2:"+db+";IFEXISTS=TRUE")) {
      try(Statement st=c.createStatement()) {
        st.execute("CREATE TABLE TSUGI_QA_ONLY_PAYLOAD (ID INTEGER PRIMARY KEY, PAYLOAD BINARY LARGE OBJECT)");
      }
      byte[] payload=new byte[1024*1024];
      Random random=new Random(27531);
      try(PreparedStatement insert=c.prepareStatement("INSERT INTO TSUGI_QA_ONLY_PAYLOAD(ID,PAYLOAD) VALUES(?,?)")){
        c.setAutoCommit(false);
        for(int i=1;i<=64;i++){
          random.nextBytes(payload);insert.setInt(1,i);
          insert.setBinaryStream(2,new ByteArrayInputStream(payload),payload.length);
          if(insert.executeUpdate()!=1)throw new IllegalStateException("Fixture insert failed");
        }
        c.commit();c.setAutoCommit(true);
      }
      try(Statement st=c.createStatement();ResultSet rs=st.executeQuery("SELECT COUNT(*) FROM TSUGI_QA_ONLY_PAYLOAD")){
        if(!rs.next() || rs.getInt(1)!=64)throw new IllegalStateException("Fixture row count mismatch");
      }
      try(Statement st=c.createStatement()){st.execute("CHECKPOINT SYNC");}
    }
    System.out.println("PASS authored closed H2 fixture, 64 synthetic MiB in isolated QA-only table; file bytes="+Files.size(file));
  }
}
