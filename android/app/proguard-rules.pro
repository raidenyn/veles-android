# Keep file/line info so release crash traces are mappable via mapping.txt.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Protobuf-javalite finds message fields by their original names; R8 would rename them and no
# library ships a rule, so reading or writing the settings would throw in a release build.
-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite { <fields>; }
