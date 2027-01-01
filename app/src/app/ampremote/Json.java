package app.ampremote;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * A small, strict JSON reader for replies from the internet. It has no Android
 * parts, so the tests run the same code as the phone. Results are Map, List,
 * String, Long, Double, Boolean or null.
 */
final class Json {
    private static final int MAX_DEPTH = 32;
    private final String text;
    private int at;

    private Json(String text) {
        this.text = text;
    }

    /** @throws IllegalArgumentException if the text is not exactly one JSON value */
    static Object parse(String text) {
        Json reader = new Json(text);
        Object value = reader.value(0);
        reader.space();
        if (reader.at != text.length()) throw reader.bad();
        return value;
    }

    private IllegalArgumentException bad() {
        return new IllegalArgumentException("Not valid JSON at " + at);
    }

    private void space() {
        while (at < text.length() && " \t\r\n".indexOf(text.charAt(at)) >= 0) at++;
    }

    private char next() {
        if (at >= text.length()) throw bad();
        return text.charAt(at++);
    }

    private boolean take(char wanted) {
        space();
        if (at >= text.length() || text.charAt(at) != wanted) return false;
        at++;
        return true;
    }

    private void need(char wanted) {
        if (!take(wanted)) throw bad();
    }

    private Object value(int depth) {
        if (depth > MAX_DEPTH) throw bad();
        space();
        if (at >= text.length()) throw bad();
        switch (text.charAt(at)) {
            case '{': return object(depth);
            case '[': return array(depth);
            case '"': return string();
            case 't': return word("true", Boolean.TRUE);
            case 'f': return word("false", Boolean.FALSE);
            case 'n': return word("null", null);
            default: return number();
        }
    }

    private Object word(String word, Object value) {
        if (!text.startsWith(word, at)) throw bad();
        at += word.length();
        return value;
    }

    private Map<String, Object> object(int depth) {
        Map<String, Object> result = new HashMap<>();
        need('{');
        if (take('}')) return result;
        do {
            space();
            String name = string();
            need(':');
            // Two answers to one question: refuse rather than pick one.
            if (result.containsKey(name)) throw bad();
            result.put(name, value(depth + 1));
        } while (take(','));
        need('}');
        return result;
    }

    private List<Object> array(int depth) {
        List<Object> result = new ArrayList<>();
        need('[');
        if (take(']')) return result;
        do result.add(value(depth + 1)); while (take(','));
        need(']');
        return result;
    }

    private String string() {
        if (next() != '"') throw bad();
        StringBuilder result = new StringBuilder();
        while (true) {
            char c = next();
            if (c == '"') return result.toString();
            if (c < ' ') throw bad();
            if (c != '\\') {
                result.append(c);
                continue;
            }
            char escape = next();
            int simple = "\"\\/bfnrt".indexOf(escape);
            if (simple >= 0) {
                result.append("\"\\/\b\f\n\r\t".charAt(simple));
            } else if (escape == 'u') {
                int code = 0;
                for (int i = 0; i < 4; i++) {
                    int digit = Character.digit(next(), 16);
                    if (digit < 0) throw bad();
                    code = code << 4 | digit;
                }
                result.append((char) code);
            } else {
                throw bad();
            }
        }
    }

    private Object number() {
        int start = at;
        while (at < text.length() && "+-.0123456789eE".indexOf(text.charAt(at)) >= 0) at++;
        String number = text.substring(start, at);
        if (!number.matches("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][-+]?[0-9]+)?")) throw bad();
        if (number.matches("-?[0-9]{1,18}")) return Long.valueOf(number);
        return Double.valueOf(number);
    }
}
