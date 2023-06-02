#version 300 es
precision mediump float;

// attribute will receive data from a buffer
in vec2 a_position;
// all shaders have a main function
void main() {
    gl_Position = vec4(a_position, 0, 1);
}
