idf_component_register(SRCS main.c)
# The Rust static library that the driver builds on the host.
target_link_libraries(${COMPONENT_LIB} INTERFACE ${OTP26_SHIM})
