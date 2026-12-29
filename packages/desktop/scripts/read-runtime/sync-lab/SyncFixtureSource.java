package org.tsugi.fixture;

import eu.kanade.tachiyomi.source.model.Page;
import eu.kanade.tachiyomi.source.model.SChapter;
import java.io.IOException;
import java.util.List;
import java.util.stream.IntStream;
import rx.Observable;

/** Twelve synthetic pages; the existing fixture serves an original PNG on loopback. */
public class SyncFixtureSource extends DownloadFixtureSource {
    @Override public Observable<List<Page>> fetchPageList(SChapter chapter) {
        if (!chapter.getUrl().matches("/original-comic/chapter-[123]")) {
            return Observable.error(new IOException("Unknown original fixture chapter"));
        }
        String image = getBaseUrl() + chapter.getUrl() + "/page-1.png";
        return Observable.just(IntStream.range(0, 12).mapToObj(index -> new Page(index, "", image, null)).toList());
    }
}
