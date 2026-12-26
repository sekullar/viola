package com.viola.app;

import java.io.BufferedInputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bilgisayardaki akış sunucusuna salt okunur HTTP isteği. ViolaSyncPlugin gibi ham Socket kullanır: böylece uygulama genelinde
 * açık metin (http) trafiğine izin vermek gerekmez ve yalnız yerel ağ adreslerine bağlanılır.
 */
final class PcHttp {
    private static final int CONNECT_MS = 3000;
    private static final int READ_MS = 12_000;
    private static final int MAX_HEAD = 8192;
    private static final Pattern BASE = Pattern.compile("http://((\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3}):(\\d{1,5}))(/.*)?", Pattern.DOTALL);
    private static final Pattern TOKEN = Pattern.compile("/viola/stream/([0-9a-f]{64})");

    private PcHttp() {}

    /** Adresin "ip:port" kısmı; özel ağ (RFC1918) dışındaysa null. */
    static String baseOf(String url) {
        Matcher m = BASE.matcher(url == null ? "" : url);
        if (!m.matches()) return null;
        int a = Integer.parseInt(m.group(2)), b = Integer.parseInt(m.group(3)), port = Integer.parseInt(m.group(6));
        if (a > 255 || b > 255 || Integer.parseInt(m.group(4)) > 255 || Integer.parseInt(m.group(5)) > 255) return null;
        boolean lan = a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168);
        return lan && port >= 1 && port <= 65535 ? m.group(1) : null;
    }

    static String tokenOf(String url) {
        Matcher m = BASE.matcher(url == null ? "" : url);
        if (!m.matches() || m.group(7) == null) return null;
        Matcher t = TOKEN.matcher(m.group(7));
        return t.matches() ? t.group(1) : null;
    }

    static final class Response implements Closeable {
        final Socket socket;
        final InputStream in;
        int status;
        /** Gövde uzunluğu; bilinmiyorsa -1. */
        long length = -1;
        /** 206/416 yanıtında dosyanın tamamı; bilinmiyorsa -1. */
        long total = -1;

        Response(Socket socket) throws IOException {
            this.socket = socket;
            this.in = new BufferedInputStream(socket.getInputStream(), 32 * 1024);
        }

        @Override
        public void close() {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
        }
    }

    /** `from` baytından sona (ya da `to` baytına, dahil; -1: sona) kadar ister. */
    static Response get(String base, String path, long from, long to) throws IOException {
        int colon = base.indexOf(':');
        Socket s = new Socket();
        try {
            s.connect(new InetSocketAddress(base.substring(0, colon), Integer.parseInt(base.substring(colon + 1))), CONNECT_MS);
            s.setSoTimeout(READ_MS);
            String head = "GET " + path + " HTTP/1.1\r\nHost: " + base + "\r\nConnection: close\r\n"
                + (from > 0 || to >= 0 ? "Range: bytes=" + from + "-" + (to >= 0 ? to : "") + "\r\n" : "") + "\r\n";
            s.getOutputStream().write(head.getBytes(StandardCharsets.US_ASCII));
            Response r = new Response(s);
            readHead(r);
            return r;
        } catch (IOException | RuntimeException e) {
            s.close();
            throw e instanceof IOException ? (IOException) e : new IOException("Geçersiz yanıt", e);
        }
    }

    private static void readHead(Response r) throws IOException {
        StringBuilder sb = new StringBuilder();
        while (sb.length() < 4 || !"\r\n\r\n".contentEquals(sb.subSequence(sb.length() - 4, sb.length()))) {
            int c = r.in.read();
            if (c < 0 || sb.length() >= MAX_HEAD) throw new IOException("Geçersiz yanıt");
            sb.append((char) c);
        }
        String[] lines = sb.toString().split("\r\n");
        r.status = Integer.parseInt(lines[0].split(" ")[1]);
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon < 0) continue;
            String name = lines[i].substring(0, colon).trim(), value = lines[i].substring(colon + 1).trim();
            if (name.equalsIgnoreCase("Content-Length")) r.length = Long.parseLong(value);
            else if (name.equalsIgnoreCase("Content-Range")) r.total = Long.parseLong(value.substring(value.lastIndexOf('/') + 1));
        }
    }
}
