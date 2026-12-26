package com.viola.app;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/** Bilgisayardan akan şarkıların geçici önbellek kuralları. Android'e bağımlı değildir (StreamCachePlanTest). */
final class StreamCachePlan {
    /** Önbelleğin toplam sınırı. */
    static final long LIMIT_BYTES = 300L * 1024 * 1024;
    /** Önceden yüklenen akış şarkısı sayısı. */
    static final int AHEAD = 2;
    /** Akış şarkılarının MediaItem kimliği bununla başlar. */
    static final String PREFIX = "pc:";

    private StreamCachePlan() {}

    static boolean isPc(String mediaId) {
        return mediaId != null && mediaId.startsWith(PREFIX);
    }

    /** Çalma sırasıyla gelecek şarkılardan önceden yüklenecekler: ilk iki akış şarkısı (çalan ve yinelenenler hariç). */
    static List<String> wanted(String current, List<String> upcoming) {
        List<String> out = new ArrayList<>();
        for (String id : upcoming) {
            if (out.size() >= AHEAD) break;
            if (isPc(id) && !id.equals(current) && !out.contains(id)) out.add(id);
        }
        return out;
    }

    /** Silinecekler: çalan ya da önceden yüklenen şarkılar dışındaki her şey. */
    static List<String> stale(Collection<String> cached, String current, List<String> wanted) {
        List<String> out = new ArrayList<>();
        for (String id : cached) if (!id.equals(current) && !wanted.contains(id)) out.add(id);
        return out;
    }

    static boolean fits(long usedBytes, long moreBytes) {
        return moreBytes >= 0 && moreBytes <= LIMIT_BYTES - usedBytes;
    }
}
