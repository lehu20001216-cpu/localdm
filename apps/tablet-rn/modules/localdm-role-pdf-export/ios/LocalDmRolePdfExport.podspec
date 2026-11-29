Pod::Spec.new do |s|
  s.name           = 'LocalDmRolePdfExport'
  s.version        = '1.0.0'
  s.summary        = 'LocalDm role book PDF exporter for Expo'
  s.description    = 'Renders role book pages into PDF and opens UIActivityViewController.'
  s.license        = 'MIT'
  s.author         = 'LocalDm'
  s.homepage       = 'https://localdm.invalid'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'UIKit'
  s.static_framework = true
  s.source_files   = '**/*.{h,m,swift}'
end
