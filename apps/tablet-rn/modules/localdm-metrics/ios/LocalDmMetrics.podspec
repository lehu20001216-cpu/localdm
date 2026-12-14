Pod::Spec.new do |s|
  s.name           = 'LocalDmMetrics'
  s.version        = '1.0.0'
  s.summary        = 'LocalDm local experience diagnostics'
  s.description    = 'Hardware family and installed build, without per-device IDs.'
  s.license        = 'MIT'
  s.author         = 'LocalDm'
  s.homepage       = 'https://localdm.invalid'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.dependency 'ExpoModulesCore'
  s.static_framework = true
  s.source_files   = '**/*.swift'
end
