package traffic

// BusiestWindow returns the start index and the sum of the busiest run of
// size consecutive samples. It returns -1 if there are fewer than size samples.
func BusiestWindow(samples []int, size int) (start int, total int) {
	if size <= 0 || len(samples) < size {
		return -1, 0
	}
	start = -1
	for i := 0; i <= len(samples)-size+1; i++ {
		sum := 0
		for j := 0; j < size; j++ {
			sum += samples[i+j]
		}
		if start == -1 || sum > total {
			start, total = i, sum
		}
	}
	return start, total
}
