#version 300 es
precision mediump float;

out vec4 fragColor;
void main() {
    // Just set the output to a constant redish-purple
    fragColor = vec4(1, 0, 0.5, 1);
}
