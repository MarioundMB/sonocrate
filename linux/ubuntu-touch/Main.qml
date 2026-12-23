import QtQuick 2.15
import QtQuick.Window 2.15
import Lomiri.Components 1.3
import "qml"

/** Hülle für Ubuntu Touch. `MainView` gibt der App ihren Speicherort. */
MainView {
    id: view
    objectName: "mainView"
    applicationName: "sonocrate.marioundmb"
    automaticOrientation: true
    backgroundColor: "#000"
    width: units.gu(50); height: units.gu(90)

    // Eine Rastereinheit sind 8 Punkte
    readonly property real points: units.gu(1) / 8
    App {
        width: view.width / view.points; height: (view.height - (Qt.inputMethod.visible ? Qt.inputMethod.keyboardRectangle.height / Screen.devicePixelRatio : 0)) / view.points
        scale: view.points; transformOrigin: Item.TopLeft
        pixels: view.points
    }
}
