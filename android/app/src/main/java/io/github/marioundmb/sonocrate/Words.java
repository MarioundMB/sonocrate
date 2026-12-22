package io.github.marioundmb.sonocrate;

import java.util.Locale;

/** Die wenigen Texte, die Android selbst anzeigt. Sie folgen der Sprache des Handys. */
final class Words {
    private Words() {}

    static String of(String german, String english) {
        return Locale.getDefault().getLanguage().equals("de") ? german : english;
    }
}
