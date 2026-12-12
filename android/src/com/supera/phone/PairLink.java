package com.supera.phone;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Accept exactly the one-time URL produced by mac/lan.mjs. No DNS or URL normalization. */
final class PairLink {
    private static final String OCTET = "(0|[1-9][0-9]{0,2})";
    private static final Pattern FORM = Pattern.compile("http://" + OCTET + "\\." + OCTET +
            "\\." + OCTET + "\\." + OCTET + ":([1-9][0-9]{0,4})/#pair=[a-zA-Z0-9_-]{43}");

    final String url;
    final String address;

    private PairLink(String raw) {
        url = raw;
        address = raw.substring(7, raw.indexOf('/', 7));
    }

    static PairLink parse(CharSequence input) {
        if (input == null || input.length() > 80) return null;
        String raw = input.toString();
        Matcher m = FORM.matcher(raw);
        if (!m.matches()) return null;
        int a = Integer.parseInt(m.group(1));
        int b = Integer.parseInt(m.group(2));
        if (!(a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168))) return null;
        if (b > 255 || Integer.parseInt(m.group(3)) > 255 || Integer.parseInt(m.group(4)) > 255 ||
                Integer.parseInt(m.group(5)) > 65535) return null;
        return new PairLink(raw);
    }
}
