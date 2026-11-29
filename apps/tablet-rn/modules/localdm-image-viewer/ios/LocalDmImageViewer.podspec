Pod::Spec.new do |s|
  s.name           = 'LocalDmImageViewer'
  s.version        = '1.0.0'
  s.summary        = 'LocalDm native full-screen image viewer adapted from T3 Code'
  s.description    = 'Memory-bounded native iOS image gallery with serial decoding and pinch-to-zoom.'
  s.license        = 'MIT'
  s.author         = 'LocalDm'
  s.homepage       = 'https://localdm.invalid'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'ImageIO', 'UIKit', 'CoreImage'
  s.static_framework = true
  s.source_files   = '**/*.{h,m,swift}'
end
