// Erzeugt die Musik der Demo: ./synth <Stil> <Startwert> <Datei.wav>
// Alles hier ist gerechnet, es stecken keine Aufnahmen oder fremden Melodien darin.
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define RATE 44100
#define PI2 6.283185307179586
typedef struct { float *l, *r; } Bus;

static uint32_t state;
static uint32_t rnd(void) { state ^= state << 13; state ^= state >> 17; state ^= state << 5; return state; }
static double frand(void) { return rnd() / 4294967296.0; }
static int pick(int n) { return (int)(frand() * n); }
static double hz(double midi) { return 440 * pow(2, (midi - 69) / 12); }

static int total;
static Bus dry, wet, echo_;
static void add(Bus b, int i, double v, double pan) {
    if (i < 0 || i >= total) return;
    b.l[i] += v * cos((pan + 1) * PI2 / 8);
    b.r[i] += v * sin((pan + 1) * PI2 / 8);
}
static void put(int i, double v, double pan, double room, double ech) {
    add(dry, i, v, pan);
    if (room) add(wet, i, v * room, pan);
    if (ech) add(echo_, i, v * ech, -pan);
}

// --- Instrumente: Beginn und Länge in Sekunden ---------------------------

/** Gezupfte Saite (Karplus-Strong), Oktavlage nach Gitarre */
static void string_(double at, double midi, double len, double vol, double pan, double bright) {
    double f = hz(midi), period = RATE / f - 0.5;
    int n = (int)period, start = at * RATE, count = fmin(len + 1.2, 5) * RATE;
    double frac = period - n, last = 0, ap = 0, apx = 0, c = (1 - frac) / (1 + frac), body = 0;
    float *d = calloc(n + 2, sizeof(float));
    double lp = 0;
    for (int i = 0; i <= n; i++) { lp += bright * ((frand() * 2 - 1) - lp); d[i] = lp; }
    // Angezupft wird nicht in der Mitte, das nimmt dem Klang die Härte
    int comb = n * 0.18 + 1;
    for (int i = n; i >= comb; i--) d[i] -= 0.8f * d[i - comb];
    double damp = pow(0.001, 1 / (f * (midi < 55 ? 5.5 : 3.6)));
    for (int i = 0, p = 0; i < count; i++) {
        double x = d[p], y = damp * (0.52 * x + 0.48 * last);
        last = x;
        double out = c * (y - ap) + apx;
        apx = y; ap = out;
        d[p] = out;
        if (++p >= n) p = 0;
        double env = i < 60 ? i / 60.0 : 1, off = i / (double)RATE - len;
        if (off > 0) env *= exp(-off * 7);
        body += 0.09 * (x - body);
        put(start + i, (x * 0.7 + body * 0.9) * env * vol, pan, 0.28, 0);
    }
    free(d);
}
/** E-Piano aus zwei Schwingungen, die eine verbiegt die andere */
static void keys(double at, double midi, double len, double vol, double pan) {
    double f = hz(midi), a = 0, m = 0, t2 = 0;
    int start = at * RATE, count = (len + 0.6) * RATE;
    for (int i = 0; i < count; i++) {
        double t = i / (double)RATE, env = fmin(1, t * 250) * exp(-t * (0.9 + (midi - 50) * 0.02));
        if (t > len) env *= exp(-(t - len) * 11);
        a += PI2 * f / RATE; m += PI2 * f * 1.001 / RATE; t2 += PI2 * f * 14 / RATE;
        double bell = sin(t2) * exp(-t * 16) * 0.16;
        double v = sin(a + sin(m) * (0.35 + 1.1 * vol * exp(-t * 3.5)) + bell) * env * vol;
        double trem = 0.16 * sin(PI2 * 4.6 * (at + t));
        put(start + i, v, pan + trem, 0.3, 0.05);
    }
}
/** Fläche: verstimmte Sägezähne durch einen Tiefpass, der langsam aufgeht */
static void pad(double at, double midi, double len, double vol, double pan, double cut) {
    double p[4], f = hz(midi), s1[2] = {0}, s2[2] = {0};
    for (int k = 0; k < 4; k++) p[k] = frand();
    int start = at * RATE, count = (len + 1.4) * RATE;
    for (int i = 0; i < count; i++) {
        double t = i / (double)RATE, env = fmin(1, t / 0.7);
        if (t > len) env *= exp(-(t - len) * 3);
        double c = 1 - exp(-PI2 * cut * (0.55 + 0.45 * sin(PI2 * 0.07 * (at + t))) / RATE), side[2] = {0};
        for (int k = 0; k < 4; k++) {
            double inc = f * (1 + (k - 1.5) * 0.0032) / RATE;
            p[k] += inc; if (p[k] >= 1) p[k] -= 1;
            double s = 2 * p[k] - 1;
            if (p[k] < inc) { double x = p[k] / inc; s -= 2 * x - x * x - 1; }
            else if (p[k] > 1 - inc) { double x = (p[k] - 1) / inc; s -= x * x + 2 * x + 1; }
            side[k & 1] += s;
        }
        for (int s = 0; s < 2; s++) { s1[s] += c * (side[s] - s1[s]); s2[s] += c * (s1[s] - s2[s]); }
        put(start + i, s2[0] * env * vol * 0.4, pan - 0.6, 0.35, 0);
        put(start + i, s2[1] * env * vol * 0.4, pan + 0.6, 0.35, 0);
    }
}
static void bass(double at, double midi, double len, double vol, double grit) {
    double f = hz(midi), a = 0;
    int start = at * RATE, count = (len + 0.08) * RATE;
    for (int i = 0; i < count; i++) {
        double t = i / (double)RATE, env = fmin(1, t * 120) * (0.72 + 0.28 * exp(-t * 6));
        if (t > len) env *= fmax(0, 1 - (t - len) / 0.08);
        a += PI2 * f / RATE;
        double v = sin(a) + 0.28 * sin(2 * a) * exp(-t * 3) + grit * 0.3 * sin(3 * a);
        put(start + i, tanh(v * (1 + grit)) * env * vol, 0, 0.02, 0);
    }
}
/** Weiche Melodiestimme mit etwas Vibrato */
static void lead(double at, double midi, double len, double vol, double pan) {
    double f = hz(midi), a = 0, lp = 0;
    int start = at * RATE, count = (len + 0.25) * RATE;
    for (int i = 0; i < count; i++) {
        double t = i / (double)RATE, env = fmin(1, t / 0.035);
        if (t > len) env *= exp(-(t - len) * 16);
        a += PI2 * f * (1 + 0.0045 * sin(PI2 * 5.1 * t) * fmin(1, t * 2.5)) / RATE;
        double v = sin(a) + 0.33 * sin(2 * a) + 0.18 * sin(3 * a) + 0.07 * sin(4 * a);
        lp += 0.35 * (v - lp);
        put(start + i, lp * env * vol * 0.6, pan, 0.4, 0.3);
    }
}
static void arp(double at, double midi, double len, double vol, double pan, double open) {
    double f = hz(midi), p = frand(), s1 = 0, s2 = 0;
    int start = at * RATE, count = (len + 0.2) * RATE;
    for (int i = 0; i < count; i++) {
        double t = i / (double)RATE, env = fmin(1, t * 400) * exp(-t * 7);
        double inc = f / RATE; p += inc; if (p >= 1) p -= 1;
        double s = p < 0.5 ? 1 : -1, c = 1 - exp(-PI2 * (300 + open * exp(-t * 11)) / RATE);
        s1 += c * (s - s1); s2 += c * (s1 - s2);
        put(start + i, s2 * env * vol, pan, 0.2, 0.34);
    }
}
static void kick(double at, double vol) {
    double a = 0; int start = at * RATE;
    for (int i = 0; i < RATE * 0.34; i++) {
        double t = i / (double)RATE;
        a += PI2 * (46 + 105 * exp(-t * 34)) / RATE;
        put(start + i, tanh(1.5 * sin(a)) * exp(-t * 11) * vol * fmin(1, t * 900), 0, 0.015, 0);
    }
}
static void snare(double at, double vol, double soft) {
    double a = 0, hp = 0, lp = 0; int start = at * RATE;
    for (int i = 0; i < RATE * 0.3; i++) {
        double t = i / (double)RATE, n = frand() * 2 - 1;
        lp += (soft ? 0.32 : 0.62) * (n - lp); hp += 0.09 * (lp - hp);
        a += PI2 * (185 + 50 * exp(-t * 40)) / RATE;
        put(start + i, ((lp - hp) * exp(-t * (soft ? 24 : 17)) * 0.75 + sin(a) * exp(-t * 26) * 0.5) * vol, 0.05, 0.2, 0);
    }
}
static void hat(double at, double vol, double decay) {
    double x1 = 0, y1 = 0, x2 = 0, y2 = 0; int start = at * RATE;
    for (int i = 0; i < RATE * 0.25; i++) {
        double t = i / (double)RATE, n = frand() * 2 - 1;
        y1 = 0.5 * (y1 + n - x1); x1 = n; y2 = 0.5 * (y2 + y1 - x2); x2 = y1;
        put(start + i, y2 * exp(-t * decay) * vol, 0.3, 0.05, 0);
    }
}

// --- Effekte -------------------------------------------------------------

static void reverb(double size) {
    static const int comb[8] = {1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116}, all[4] = {225, 556, 441, 341};
    for (int ch = 0; ch < 2; ch++) {
        float *in = ch ? wet.r : wet.l, *other = ch ? wet.l : wet.r, *out = calloc(total, sizeof(float));
        for (int k = 0; k < 8; k++) {
            int n = comb[k] + ch * 23; float *d = calloc(n, sizeof(float)); double lp = 0;
            for (int i = 0, p = 0; i < total; i++) {
                double y = d[p]; lp = y * 0.72 + lp * 0.28;
                d[p] = (in[i] * 0.75 + other[i] * 0.25) * 0.03 + lp * size; out[i] += y;
                if (++p >= n) p = 0;
            }
            free(d);
        }
        for (int k = 0; k < 4; k++) {
            int n = all[k] + ch * 23; float *d = calloc(n, sizeof(float));
            for (int i = 0, p = 0; i < total; i++) {
                double y = d[p], v = out[i] + y * 0.5;
                d[p] = v; out[i] = y - v * 0.5;
                if (++p >= n) p = 0;
            }
            free(d);
        }
        float *to = ch ? dry.r : dry.l;
        for (int i = 0; i < total; i++) to[i] += out[i] * 2.6;
        free(out);
    }
}
/** Echo, das zwischen links und rechts springt. Es geht mit in den Hall. */
static void delay(double seconds) {
    int n = seconds * RATE; double a = 0, b = 0;
    for (int i = n; i < total; i++) {
        a += 0.25 * (echo_.r[i - n] - a); b += 0.25 * (echo_.l[i - n] - b);
        echo_.l[i] += a * 0.45; echo_.r[i] += b * 0.45;
        dry.l[i] += a; dry.r[i] += b; wet.l[i] += a * 0.3; wet.r[i] += b * 0.3;
    }
}

// --- Stücke --------------------------------------------------------------

typedef struct {
    double bpm, swing, room, cut, vinyl;
    int chords, strum, arps, drums, walking, voice, brushes, seventh;
} Style;
enum { INDIE, ELECTRONIC, FOLK, POP, JAZZ, SOUL, AMBIENT, LOFI };
static const Style styles[] = {
    //            bpm swing room  cut  vinyl  Flaeche Gitarre Arpeggio Schlagzeug Laufbass Stimme Besen Septimen
    [INDIE]      = {108, 0,    .80, 900,  0,   1, 1, 0, 1, 0, 0, 0, 0},
    [ELECTRONIC] = {118, 0,    .82, 1500, 0,   1, 0, 1, 2, 0, 0, 0, 1},
    [FOLK]       = {92,  0,    .78, 600,  0,   0, 2, 0, 0, 0, 1, 0, 0},
    [POP]        = {104, 0,    .79, 1300, 0,   1, 0, 1, 1, 0, 0, 0, 0},
    [JAZZ]       = {126, .33,  .80, 600,  0,   2, 0, 0, 3, 1, 2, 1, 1},
    [SOUL]       = {84,  .14,  .78, 800,  0,   2, 0, 0, 1, 0, 0, 0, 1},
    [AMBIENT]    = {72,  0,    .88, 700,  0,   1, 0, 3, 0, 0, 2, 0, 1},
    [LOFI]       = {78,  .22,  .76, 650,  .006, 2, 0, 0, 4, 0, 2, 0, 1},
};
/** Stufen der Tonleiter, gute alte Bekannte. Dur und Moll getrennt. */
static const int major[6][4] = {{0, 4, 5, 3}, {5, 3, 0, 4}, {0, 5, 3, 4}, {3, 0, 4, 5}, {0, 2, 3, 4}, {1, 4, 0, 5}};
static const int minor[5][4] = {{0, 5, 2, 6}, {0, 3, 5, 6}, {0, 6, 5, 6}, {5, 6, 0, 0}, {0, 2, 5, 4}};
static const int steps[2][7] = {{0, 2, 4, 5, 7, 9, 11}, {0, 2, 3, 5, 7, 8, 10}};

static int mood, root;
static int note(int degree) { int o = (degree + 70) / 7 - 10; return root + 12 * o + steps[mood][(degree + 70) % 7]; }

typedef struct { int step, len, degree; } Tone;
/** Ein Motiv über zwei Takte: kleine Schritte, Pausen, auf betonten Schlägen Töne des Akkords */
static int motif(Tone *out, int dense, const int *chords) {
    int n = 0, at = pick(3) ? 0 : 2, deg = 7 + (pick(3) * 2);
    while (at < 30) {
        static const int lens[2][5] = {{4, 6, 8, 4, 12}, {2, 4, 2, 6, 4}};
        int len = lens[dense][pick(5)];
        if (at + len > 32) len = 32 - at;
        if (at % 8 == 0) {
            int c = chords[at / 16], best = deg, near = 99;
            for (int d = deg - 3; d <= deg + 3; d++) { int r = ((d - c) % 7 + 7) % 7; if ((r == 0 || r == 2 || r == 4) && abs(d - deg) + (d == deg) < near) near = abs(d - deg) + (d == deg), best = d; }
            deg = best;
        }
        if (deg < 5) deg += 2;
        if (deg > 14) deg -= 3;
        if (!(pick(6) == 0 && n)) out[n++] = (Tone){at, len, deg};
        at += len;
        static const int moves[8] = {-1, 1, -1, 1, -2, 2, 0, 1};
        deg += moves[pick(8)];
    }
    return n;
}

int main(int argc, char **argv) {
    if (argc < 4) return 1;
    int style = atoi(argv[1]);
    Style s = styles[style];
    state = 2463534242u ^ (atoi(argv[2]) * 2654435761u);
    for (int i = 0; i < 20; i++) rnd();

    mood = style == FOLK || style == POP || style == INDIE ? pick(3) == 0 : style == AMBIENT ? pick(2) : pick(3) != 0;
    root = 57 + pick(8) - 4;
    double beat = 60 / (s.bpm * (0.94 + 0.12 * frand())), bar = 4 * beat, six = beat / 4;
    const int *a = mood ? minor[pick(5)] : major[pick(6)], *b = mood ? minor[pick(5)] : major[pick(6)];
    if (a == b) b = mood ? minor[(pick(4) + 1) % 5] : major[(pick(5) + 1) % 6];

    // Einleitung, Strophe, Refrain, Strophe, Refrain, Ausklang. In Takten, je Akkord einer.
    int form[] = {4, 8, 8, 8, 8, 4}, bars = 0, parts = 6;
    if (bar < 2.2) { form[1] = form[3] = 12; form[2] = form[4] = 12; }
    for (int i = 0; i < parts; i++) bars += form[i];
    total = (bars * bar + 6) * RATE;
    Bus *all[] = {&dry, &wet, &echo_};
    for (int i = 0; i < 3; i++) { all[i]->l = calloc(total, 4); all[i]->r = calloc(total, 4); }

    Tone verse[2][32], chorus[2][32];
    int nv[2], nc[2];
    for (int i = 0; i < 2; i++) { nv[i] = motif(verse[i], 0, a + i * 2); nc[i] = motif(chorus[i], style != AMBIENT && style != FOLK, b + i * 2); }
    static const int picks[3][8] = {{0, 2, 3, 4, 1, 3, 2, 4}, {0, 3, 2, 4, 1, 4, 3, 2}, {0, 2, 4, 3, 1, 2, 4, 2}};
    const int *finger = picks[pick(3)];
    int arpUp = pick(2), kickPattern = pick(3), bassPattern = pick(3);
    double *kicks = calloc(bars * 16 + 1, sizeof(double)); int nk = 0;

    int n = 0;
    for (int part = 0; part < parts; part++) for (int k = 0; k < form[part]; k++, n++) {
        int isChorus = part == 2 || part == 4, intro = part == 0, outro = part == 5, last = k == form[part] - 1;
        const int *prog = isChorus ? b : a;
        int c = outro && last ? 0 : prog[k % 4], next = prog[(k + 1) % 4];
        double t0 = n * bar, lift = isChorus ? 1 : 0.82;
#define AT(q) (t0 + (q) * six + ((q) % 4 == 2 ? s.swing * 2 * six : 0) + (frand() - 0.5) * 0.008)
        // Akkordtöne eng beieinander, damit nichts springt
        int chord[4], voices = s.seventh ? 4 : 3;
        for (int i = 0; i < voices; i++) { chord[i] = note(c + i * 2); while (chord[i] > root + 10) chord[i] -= 12; while (chord[i] < root - 3) chord[i] += 12; }

        if (s.chords == 1) for (int i = 0; i < voices; i++) pad(t0, chord[i], bar * 0.96, 0.085 * lift, 0, s.cut * (isChorus ? 1.5 : 1));
        if (s.chords == 2) {
            // E-Piano: in der Strophe ruhig, im Refrain mit Antwort auf der Zwei-und
            for (int i = 0; i < voices; i++) keys(AT(0) + i * 0.012, chord[i], bar * (isChorus ? 0.42 : 0.8), 0.15 * lift, -0.15 + i * 0.1);
            if (isChorus || k % 2) for (int i = 0; i < voices; i++) keys(AT(style == JAZZ ? 6 : 10) + i * 0.008, chord[i], beat * 1.2, 0.11 * lift, -0.15 + i * 0.1);
        }
        if (s.strum) {
            int six_[5] = {note(c) - 12, note(c + 4) - 12, note(c), note(c + 2), note(c + 4)};
            while (six_[0] < 40) for (int i = 0; i < 5; i++) six_[i] += 12;
            if (s.strum == 2 || !isChorus) for (int q = 0; q < 8 && !(outro && last && q); q++) string_(AT(q * 2), six_[finger[q]], beat * 1.7, (q ? 0.2 : 0.27) * (0.9 + 0.2 * frand()), q % 2 ? 0.35 : -0.25, 0.42);
            else for (int q = 0; q < 16; q++) if (strchr("0368bce", "0123456789abcdef"[q])) for (int i = 0; i < 5; i++) string_(AT(q) + (q % 4 == 2 ? 4 - i : i) * 0.011, six_[i], beat * 0.8, 0.11 * (q % 4 ? 0.8 : 1), -0.4 + i * 0.05, 0.5);
            if (outro && last) for (int i = 0; i < 5; i++) string_(t0 + i * 0.05, six_[i], 4, 0.2, 0, 0.4);
        }
        if (s.arps && !(outro && last)) {
            int slow = s.arps == 3 ? 4 : 2;
            for (int q = 0; q < 16; q += slow) {
                int i = (q / slow) % 6, up = arpUp ? i : 5 - i, deg = c + (up % 3) * 2 + (up / 3) * 7;
                if (s.arps == 3) keys(AT(q), note(deg - 7) + 12, beat * 1.5, 0.075, (q % 8 ? 0.5 : -0.5));
                else arp(AT(q), note(deg - 7) + (root < 58 ? 12 : 0), six * 2, 0.1 * (intro ? 0.5 + k * 0.15 : lift), q % 4 ? 0.45 : -0.45, isChorus ? 3200 : 1300 + 150 * k);
            }
        }
        // Bass
        if (!intro || k > 1) {
            int low = note(c); while (low > 45) low -= 12; while (low < 33) low += 12;
            int to = note(next); while (to > 45) to -= 12; while (to < 33) to += 12;
            if (outro && last) bass(t0, low, 3, 0.2, 0);
            else if (s.walking) { int w[4] = {low, note(c + 2), note(c + 4), to + (pick(2) ? 1 : -1)}; for (int i = 0; i < 4; i++) { while (w[i] > 50) w[i] -= 12; while (w[i] < 33) w[i] += 12; bass(AT(i * 4), w[i], beat * 0.85, 0.27, 0.1); } }
            else if (style == AMBIENT || style == FOLK) bass(t0, low, bar * 0.9, 0.17, 0);
            else if (style == ELECTRONIC) { for (int q = 2; q < 16; q += 4) bass(AT(q), low, six * 1.7, 0.26, 0.5); if (isChorus) bass(AT(15), low + 12, six * 0.9, 0.16, 0.5); }
            else {
                static const int hits[3][4] = {{0, 6, 8, 14}, {0, 3, 8, 11}, {0, 7, 10, 14}};
                for (int i = 0; i < 4; i++) bass(AT(hits[bassPattern][i]), i == 3 ? (to > low ? to - 2 : to + 2) : i == 1 ? low : low, six * (i % 2 ? 1.8 : 4), 0.25 * (i % 2 ? 0.8 : 1), style == INDIE ? 0.4 : 0.15);
            }
        }
        // Schlagzeug
        int beatOn = s.drums && !(intro && s.drums != 2) && !outro, fill = beatOn && last && part < 5;
        if (s.drums == 2 && (intro ? k > 1 : outro ? k < 2 : 1)) beatOn = 1;
        if (beatOn) {
            static const char *kp[3] = {"x.....x.x.......", "x.......x.x.....", "x..x....x......x"};
            for (int q = 0; q < 16; q++) {
                double t = AT(q);
                int k_ = s.drums == 2 ? q % 4 == 0 : s.drums == 3 ? 0 : kp[kickPattern][q] == 'x';
                if (k_) { kick(t, s.drums == 4 ? 0.4 : 0.52); kicks[nk++] = t; }
                if (s.drums == 3) { if (q % 4 == 0 || q % 8 == 6) hat(t, q % 8 == 4 ? 0.12 : 0.085, 13); if (q % 8 == 4) hat(t, 0.1, 60); if (q == 0) kick(t, 0.16); }
                else {
                    if (q % 8 == 4) snare(t, s.drums == 4 ? 0.34 : 0.4, s.drums == 4);
                    if (q % 2 == 0) hat(t, (q % 4 == 2 ? 0.13 : 0.085) * lift, s.drums == 2 && q % 4 == 2 ? 22 : 55);
                    if (isChorus && q % 2 && s.drums != 4) hat(t, 0.04, 70);
                }
                if (fill && q > 11 && s.drums != 3) snare(t, 0.14 + 0.06 * (q - 11), 1);
            }
        }
        // Melodie: Motiv, Motiv, Antwort, Motiv
        if (!intro && !outro && k % 2 == 0 && !(part == 1 && k < 4)) {
            int alt = (k / 2) % 4 == 2 || (k / 2) % 2, cnt = isChorus ? nc[alt] : nv[alt];
            Tone *m = isChorus ? chorus[alt] : verse[alt];
            for (int i = 0; i < cnt; i++) {
                int d = m[i].degree; double t = AT(m[i].step), len = m[i].len * six * 0.9;
                // Der letzte Ton einer Zeile ruht auf dem Akkord
                if (i == cnt - 1) { int g = prog[(k + 1) % 4]; for (int q = 0; q < 7; q++) { int r = ((d - q - g) % 7 + 7) % 7; if (r == 0 || r == 2 || r == 4) { d -= q; break; } } }
                if (s.voice == 0) lead(t, note(d), len, 0.17 * lift, 0.08);
                else if (s.voice == 1) string_(t, note(d) + (note(d) < 62 ? 12 : 0), len * 1.4, 0.36, 0.15, 0.62);
                else keys(t, note(d) + (root < 58 ? 12 : 0), len, 0.2, 0.2);
            }
        }
    }
    delay(beat * 0.75);
    reverb(s.room);

    // Alles außer der Trommel weicht bei jedem Schlag kurz aus: beim Elektronischen deutlich, sonst kaum
    double depth = style == ELECTRONIC ? 0.32 : 0.1; int next = 0; double since = 9, peak = 0, sum = 0;
    double lowL = 0, lowR = 0, offL = 0, offR = 0;
    for (int i = 0; i < total; i++) {
        double t = i / (double)RATE;
        if (next < nk && t >= kicks[next]) since = 0, next++;
        else since += 1.0 / RATE;
        double duck = 1 - depth * exp(-since * 9) * (since > 0.05 ? 1 : since / 0.05);
        double l = dry.l[i] * duck, r = dry.r[i] * duck;
        if (s.vinyl) { double c = frand() > 0.99994 ? frand() * 0.16 : 0, h = (frand() - 0.5) * s.vinyl; l += h + c; r += h + c * 0.6; }
        if (style == LOFI) { lowL += 0.42 * (l - lowL); lowR += 0.42 * (r - lowR); l = lowL; r = lowR; }
        // Unhörbar Tiefes weg, und die Seiten etwas weiter auseinander
        offL += 0.004 * (l - offL); offR += 0.004 * (r - offR); l -= offL; r -= offR;
        double mid = (l + r) / 2, side = (l - r) / 2 * 1.9;
        l = mid + side; r = mid - side;
        dry.l[i] = l; dry.r[i] = r; sum += l * l + r * r;
    }
    double gain = 0.17 / sqrt(sum / (2.0 * total));
    for (int i = 0; i < total; i++) {
        double t = i / (double)RATE, end = total / (double)RATE - t, fade = fmin(1, end / 4) * fmin(1, t * 60);
        dry.l[i] = tanh(dry.l[i] * gain * 1.05) * fade; dry.r[i] = tanh(dry.r[i] * gain * 1.05) * fade;
        peak = fmax(peak, fmax(fabs(dry.l[i]), fabs(dry.r[i])));
    }
    FILE *f = fopen(argv[3], "wb");
    if (!f) return 1;
    uint32_t bytes = total * 4, head[] = {0x46464952, 36 + bytes, 0x45564157, 0x20746d66, 16, 0x00020001, RATE, RATE * 4, 0x00100004, 0x61746164, bytes};
    fwrite(head, 4, 11, f);
    double level = 0.89 / peak;
    for (int i = 0; i < total; i++) { int16_t v[2] = {lrint(dry.l[i] * level * 32767 + frand() - 0.5), lrint(dry.r[i] * level * 32767 + frand() - 0.5)}; fwrite(v, 2, 2, f); }
    fclose(f);
    printf("%.0f s, %.0f bpm, %s\n", total / (double)RATE, 60 / beat, mood ? "Moll" : "Dur");
    return 0;
}
