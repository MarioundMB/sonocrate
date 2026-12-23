#pragma once
#include <QDBusAbstractAdaptor>
#include <QDBusConnection>
#include <QDBusMessage>
#include <QDBusObjectPath>
#include <QVariantMap>

/**
 * MPRIS: Medientasten, Kopfhörer und Sperrbildschirm unter Linux.
 * QML setzt die Eigenschaften und hört auf die Signale.
 */
class Mpris : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QVariantMap song MEMBER song WRITE setSong)
    Q_PROPERTY(bool playing MEMBER playing WRITE setPlaying)
    Q_PROPERTY(double time MEMBER time)

public:
    Mpris();
    QVariantMap song;
    bool playing = false;
    double time = 0;

    QString status() const { return playing ? "Playing" : song.isEmpty() ? "Stopped" : "Paused"; }
    QVariantMap metadata() const
    {
        if (song.isEmpty()) return {};
        QVariantMap m{
            {"mpris:trackid", QVariant::fromValue(QDBusObjectPath("/io/github/marioundmb/sonocrate/song"))},
            {"mpris:length", qlonglong(song["duration"].toDouble() * 1e6)},
            {"xesam:title", song["title"].toString()},
            {"xesam:album", song["album"].toString()},
            {"xesam:artist", QStringList{song["artist"].toString()}},
        };
        return m;
    }
    void setSong(const QVariantMap &s)
    {
        song = s;
        tell({{"Metadata", metadata()}, {"PlaybackStatus", status()}});
    }
    void setPlaying(bool on)
    {
        playing = on;
        tell({{"PlaybackStatus", status()}});
    }

Q_SIGNALS:
    void play();
    void pause();
    void toggle();
    void next();
    void previous();
    /** Stelle in Sekunden */
    void seek(double to);
    void raise();

private:
    void tell(const QVariantMap &changed)
    {
        QDBusMessage m = QDBusMessage::createSignal("/org/mpris/MediaPlayer2", "org.freedesktop.DBus.Properties", "PropertiesChanged");
        m << QString("org.mpris.MediaPlayer2.Player") << changed << QStringList();
        QDBusConnection::sessionBus().send(m);
    }
};

class MprisRoot : public QDBusAbstractAdaptor
{
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.mpris.MediaPlayer2")
    Q_PROPERTY(bool CanQuit READ no)
    Q_PROPERTY(bool CanRaise READ yes)
    Q_PROPERTY(bool HasTrackList READ no)
    Q_PROPERTY(QString Identity READ name)
    Q_PROPERTY(QString DesktopEntry READ entry)
    Q_PROPERTY(QStringList SupportedUriSchemes READ none)
    Q_PROPERTY(QStringList SupportedMimeTypes READ none)

public:
    explicit MprisRoot(Mpris *p) : QDBusAbstractAdaptor(p), mpris(p) {}
    bool no() const { return false; }
    bool yes() const { return true; }
    QString name() const { return "Sonocrate"; }
    QString entry() const { return "io.github.marioundmb.sonocrate"; }
    QStringList none() const { return {}; }
public Q_SLOTS:
    void Raise() { Q_EMIT mpris->raise(); }
    void Quit() {}

private:
    Mpris *mpris;
};

class MprisPlayer : public QDBusAbstractAdaptor
{
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.mpris.MediaPlayer2.Player")
    Q_PROPERTY(QString PlaybackStatus READ status)
    Q_PROPERTY(QVariantMap Metadata READ metadata)
    Q_PROPERTY(qlonglong Position READ position)
    Q_PROPERTY(double Rate READ one)
    Q_PROPERTY(double MinimumRate READ one)
    Q_PROPERTY(double MaximumRate READ one)
    Q_PROPERTY(double Volume READ one)
    Q_PROPERTY(bool CanGoNext READ yes)
    Q_PROPERTY(bool CanGoPrevious READ yes)
    Q_PROPERTY(bool CanPlay READ yes)
    Q_PROPERTY(bool CanPause READ yes)
    Q_PROPERTY(bool CanSeek READ yes)
    Q_PROPERTY(bool CanControl READ yes)

public:
    explicit MprisPlayer(Mpris *p) : QDBusAbstractAdaptor(p), mpris(p) {}
    QString status() const { return mpris->status(); }
    QVariantMap metadata() const { return mpris->metadata(); }
    qlonglong position() const { return qlonglong(mpris->time * 1e6); }
    double one() const { return 1; }
    bool yes() const { return true; }
public Q_SLOTS:
    void Play() { Q_EMIT mpris->play(); }
    void Pause() { Q_EMIT mpris->pause(); }
    void Stop() { Q_EMIT mpris->pause(); }
    void PlayPause() { Q_EMIT mpris->toggle(); }
    void Next() { Q_EMIT mpris->next(); }
    void Previous() { Q_EMIT mpris->previous(); }
    void Seek(qlonglong by) { Q_EMIT mpris->seek(qMax(0.0, mpris->time + by / 1e6)); }
    void SetPosition(const QDBusObjectPath &, qlonglong to) { Q_EMIT mpris->seek(to / 1e6); }

private:
    Mpris *mpris;
};

inline Mpris::Mpris()
{
    new MprisRoot(this);
    new MprisPlayer(this);
    QDBusConnection bus = QDBusConnection::sessionBus();
    bus.registerObject("/org/mpris/MediaPlayer2", this, QDBusConnection::ExportAdaptors);
    bus.registerService("org.mpris.MediaPlayer2.io.github.marioundmb.sonocrate");
}
