package tsugi.bench;
import eu.kanade.tachiyomi.source.Source;
import eu.kanade.tachiyomi.source.SourceFactory;
import java.util.List;
public final class SyntheticFactory implements SourceFactory {
  public List<Source> createSources(){return List.of(new Synthetic(false),new Synthetic(true));}
}
