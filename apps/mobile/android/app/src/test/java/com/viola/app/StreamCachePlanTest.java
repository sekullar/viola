package com.viola.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

public class StreamCachePlanTest {
    private static List<String> l(String... ids) {
        return Arrays.asList(ids);
    }

    @Test
    public void preloadsFirstTwoStreamsInPlayOrder() {
        assertEquals(l("pc:a", "pc:b"), StreamCachePlan.wanted("7", l("8", "pc:a", "9", "pc:b", "pc:c")));
        assertEquals(l("pc:b"), StreamCachePlan.wanted("pc:a", l("pc:a", "pc:b", "pc:b")));
        assertEquals(Collections.emptyList(), StreamCachePlan.wanted(null, l("1", "2")));
    }

    @Test
    public void dropsPlayedAndSkipped() {
        assertEquals(l("pc:old"), StreamCachePlan.stale(l("pc:old", "pc:now", "pc:next"), "pc:now", l("pc:next")));
        assertEquals(l("pc:a"), StreamCachePlan.stale(l("pc:a"), null, Collections.emptyList()));
    }

    @Test
    public void neverExceedsLimit() {
        long mb = 1024 * 1024;
        assertTrue(StreamCachePlan.fits(290 * mb, 10 * mb));
        assertFalse(StreamCachePlan.fits(290 * mb, 10 * mb + 1));
        assertFalse(StreamCachePlan.fits(0, 301 * mb));
        assertFalse("boyutu bilinmeyen", StreamCachePlan.fits(0, -1));
        assertFalse("taşma", StreamCachePlan.fits(1, Long.MAX_VALUE));
    }

    @Test
    public void acceptsOnlyLanStreamAddresses() {
        String token = String.join("", Collections.nCopies(32, "ab"));
        assertEquals(token, PcHttp.tokenOf("http://192.168.1.5:47921/viola/stream/" + token));
        assertEquals("192.168.1.5:47921", PcHttp.baseOf("http://192.168.1.5:47921/viola/stream/" + token));
        assertEquals("10.0.0.5:80", PcHttp.baseOf("http://10.0.0.5:80"));
        for (String bad : l("http://8.8.8.8:80", "http://100.100.1.1:80", "http://172.32.0.1:80", "https://10.0.0.1:80", "http://10.0.0.1", "http://10.0.0.1:99999", "http://10.0.0.999:80", "http://evil@10.0.0.1:80", "http://ev.il:80", "")) {
            assertEquals(bad, null, PcHttp.baseOf(bad));
        }
        assertEquals(null, PcHttp.tokenOf("http://192.168.1.5:1/viola/stream/../x"));
        assertEquals(null, PcHttp.tokenOf("http://192.168.1.5:1/viola/stream/" + token + "\r\nX: y"));
    }
}
