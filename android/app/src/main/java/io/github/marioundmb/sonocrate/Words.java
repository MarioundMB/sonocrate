package io.github.marioundmb.sonocrate;

import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Die wenigen Texte, die Android selbst anzeigt. Sie folgen der Sprache des Handys. */
final class Words {
    private Words() {}

    private static final List<String> LANGUAGES = Arrays.asList("fr", "es", "it", "pt", "nl", "pl", "ro");
    /** Englischer Text und dahinter die Übersetzungen in der Reihenfolge von LANGUAGES */
    private static final Map<String, String[]> OTHERS = new HashMap<>();
    static {
        OTHERS.put("Play", new String[] { "Lecture", "Reproducir", "Riproduci", "Reproduzir", "Afspelen", "Odtwórz", "Redă" });
        OTHERS.put("Cable", new String[] { "Câble", "Cable", "Cavo", "Cabo", "Kabel", "Kabel", "Cablu" });
        OTHERS.put("Phone speaker", new String[] { "Haut-parleur du téléphone", "Altavoz del móvil", "Altoparlante del telefono", "Altifalante do telemóvel", "Telefoonspeaker", "Głośnik telefonu", "Difuzorul telefonului" });
        OTHERS.put("Next", new String[] { "Suivant", "Siguiente", "Avanti", "Seguinte", "Volgende", "Dalej", "Următorul" });
        OTHERS.put("Playback", new String[] { "Lecture", "Reproducción", "Riproduzione", "Reprodução", "Afspelen", "Odtwarzanie", "Redare" });
        OTHERS.put("Back", new String[] { "Retour", "Atrás", "Indietro", "Voltar", "Terug", "Wstecz", "Înapoi" });
    }

    static String of(String german, String english) {
        String language = Locale.getDefault().getLanguage();
        if (language.equals("de")) return german;
        int at = LANGUAGES.indexOf(language);
        String[] words = OTHERS.get(english);
        return at < 0 || words == null ? english : words[at];
    }
}
