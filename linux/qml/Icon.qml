import QtQuick 2.15
import "icons.js" as Icons
/** Linien aus Lucide, in jeder Farbe */
Image {
    property string name
    property color color: "#fff"
    property bool full: false
    property int size: 24
    width: size; height: size
    sourceSize.width: Math.ceil(size * app.pixels); sourceSize.height: Math.ceil(size * app.pixels)
    source: name ? Icons.svg(name, String(color), full) : ""
}
