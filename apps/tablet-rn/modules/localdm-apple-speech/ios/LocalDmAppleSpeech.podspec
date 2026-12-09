Pod::Spec.new do |s|
  s.name             = 'LocalDmAppleSpeech'
  s.version          = '1.0.0'
  s.summary          = 'LocalDm on-device Apple speech recognizer for Expo'
  s.description      = 'Provides zero-copy iOS 26 SpeechAnalyzer and legacy on-device SFSpeechRecognizer Chinese transcription.'
  s.license          = 'MIT'
  s.author           = 'LocalDm'
  s.homepage         = 'https://localdm.invalid'
  s.platforms        = { :ios => '16.4' }
  s.source           = { :git => '' }
  s.dependency 'ExpoModulesCore'
  s.frameworks       = 'Speech', 'AVFoundation'
  s.static_framework = true
  s.source_files     = '**/*.{h,m,swift}'
end
