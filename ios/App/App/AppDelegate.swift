import UIKit
import AVFoundation
import Capacitor

// 화면 생성과 딥링크 수신은 SceneDelegate 가 맡는다. scene 방식에서는 open url 등이 여기로 오지 않는다.
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 음악 플레이어: 무음 스위치와 무관하게 소리가 나고 백그라운드에서도 재생이 이어지도록 한다.
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        return true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }

}
