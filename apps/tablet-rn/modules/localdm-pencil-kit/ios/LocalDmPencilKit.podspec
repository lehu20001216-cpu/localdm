Pod::Spec.new do |s|
  s.name           = 'LocalDmPencilKit'
  s.version        = '1.0.0'
  s.summary        = 'LocalDm Apple PencilKit canvas module for Expo'
  s.description    = 'Apple Pencil-only PKCanvasView with per-session/role/page persistence.'
  s.license        = 'MIT'
  s.author         = 'LocalDm'
  s.homepage       = 'https://localdm.invalid'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'PencilKit', 'CoreImage', 'UIKit'
  s.static_framework = true
  s.source_files   = '**/*.{h,m,swift}'
end
